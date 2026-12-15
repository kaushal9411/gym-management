'use client';

import * as React from 'react';
import { toast } from 'sonner';
import { Plus, X } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { toAdminServiceError } from '@/features/auth/services/api-client';
import { Chip, Panel } from '@/features/dashboard/components/ui';
import { ConfirmRow } from '@/features/payments/components/pay-kit';
import { FIELD, Field } from '@/features/shell/components/page-kit';
import { ErrorNote } from '@/features/tenants/components/detail/tabs/_shared/kit';
import { cn } from '@/lib/utils';
import { useSaveWhatsAppTemplates, useWhatsAppTemplates } from '../hooks/use-whatsapp';
import type { WhatsAppEventDef, WhatsAppTemplateMapping } from '../types';

const TEMPLATE_NAME = /^[a-z0-9_]{1,512}$/;
const LANGUAGE = /^[a-z]{2,3}(_[A-Z]{2,3})?$/;

interface Draft {
  /** Index being edited, or null for a new row. */
  index: number | null;
  eventKey: string;
  templateName: string;
  languageCode: string;
  bodyParams: string[];
  headerParam: string;
}

const emptyDraft = (eventKey = ''): Draft => ({ index: null, eventKey, templateName: '', languageCode: 'en', bodyParams: ['gymName'], headerParam: '' });

function draftError(d: Draft): string | null {
  if (!d.eventKey) return 'Choose a message type.';
  if (!TEMPLATE_NAME.test(d.templateName.trim())) return 'Template name: lowercase letters, digits and _ exactly as approved in Meta.';
  if (!LANGUAGE.test(d.languageCode.trim())) return 'Language code looks like en or en_US (the approved template\'s language).';
  if (d.bodyParams.length > 10) return 'At most 10 body variables.';
  if (!d.bodyParams.includes('gymName') && d.headerParam !== 'gymName') return 'Include gymName so members can see which gym the message is from.';
  return null;
}

/** Ordered variable chips: {{1}} gymName, {{2}} firstName ... */
function VarChips({ names, onRemove }: { names: string[]; onRemove?: (i: number) => void }) {
  if (names.length === 0) return <span className="text-xs text-muted-foreground">No variables</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {names.map((n, i) => (
        <span key={`${n}-${i}`} className="inline-flex items-center gap-1 rounded-md border bg-muted/40 px-1.5 py-0.5 font-mono text-[11px]">
          <span className="text-muted-foreground">{`{{${i + 1}}}`}</span>{n}
          {onRemove ? (
            <button type="button" aria-label={`Remove ${n}`} className="rounded text-muted-foreground hover:text-foreground" onClick={() => onRemove(i)}><X className="size-3" aria-hidden /></button>
          ) : null}
        </span>
      ))}
    </span>
  );
}

/**
 * Event -> approved Meta template mapping. Meta only delivers business-initiated WhatsApp messages as approved
 * templates, so an event without a row here is SKIPPED (recorded in the gym's Message Log), never sent as free text.
 */
export function WhatsAppTemplatesPanel({ canManage }: { canManage: boolean }) {
  const q = useWhatsAppTemplates();
  const save = useSaveWhatsAppTemplates();
  const [draft, setDraft] = React.useState<Draft | null>(null);
  const [addVar, setAddVar] = React.useState('');
  const [confirmRemove, setConfirmRemove] = React.useState<number | null>(null);

  if (q.isPending) return <Skeleton className="h-64 rounded-[14px]" />;
  if (q.isError || !q.data) return <ErrorNote what="WhatsApp templates" message={q.error?.message} onRetry={() => void q.refetch()} />;

  const { templates, events } = q.data;
  const eventByKey = new Map<string, WhatsAppEventDef>(events.map((e) => [e.key, e]));
  const mappedKeys = new Set(templates.map((t) => t.eventKey));
  const unmapped = events.filter((e) => !mappedKeys.has(e.key));
  const draftEvent = draft ? eventByKey.get(draft.eventKey) : undefined;
  const error = draft ? draftError(draft) : null;

  const persist = async (next: WhatsAppTemplateMapping[], okMessage: string) => {
    try {
      await save.mutateAsync(next);
      toast.success(okMessage);
      return true;
    } catch (err) {
      toast.error(toAdminServiceError(err).message);
      return false;
    }
  };

  const onSaveDraft = async () => {
    if (!draft || error) return;
    const row: WhatsAppTemplateMapping = {
      eventKey: draft.eventKey,
      templateName: draft.templateName.trim(),
      languageCode: draft.languageCode.trim(),
      bodyParams: draft.bodyParams,
      headerParams: draft.headerParam ? [draft.headerParam] : [],
    };
    const next = draft.index === null ? [...templates, row] : templates.map((t, i) => (i === draft.index ? row : t));
    if (await persist(next, 'WhatsApp template mapping saved')) setDraft(null);
  };

  const onRemove = async (index: number) => {
    if (await persist(templates.filter((_, i) => i !== index), 'Mapping removed — that message type is now skipped on WhatsApp')) setConfirmRemove(null);
  };

  return (
    <Panel
      title="WhatsApp templates"
      hint="Map each message type to a template approved in Meta (WhatsApp Manager > Message templates). Unmapped types are skipped on WhatsApp."
      right={<Chip tone={templates.length ? 'green' : 'amber'}>{templates.length} of {events.length} mapped</Chip>}
    >
      <div className="space-y-3">
        <p className="text-xs text-muted-foreground">
          Variables fill the approved template&apos;s <code>{'{{1}}'}</code>, <code>{'{{2}}'}</code>… in order. Every mapping must include <b>gymName</b> so members know which gym wrote.
          For gym campaigns, create a generic template such as <i>&quot;Update from {'{{1}}'}: {'{{2}}'}&quot;</i> and map <b>Campaigns</b> to <code>gymName</code>, <code>message</code> — Meta must approve it first.
        </p>

        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full min-w-[720px] text-[13px]">
            <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-semibold">Message type</th>
                <th className="px-3 py-2 font-semibold">Template</th>
                <th className="px-3 py-2 font-semibold">Language</th>
                <th className="px-3 py-2 font-semibold">Variables (in order)</th>
                <th className="px-3 py-2" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {templates.length === 0 ? (
                <tr><td colSpan={5} className="px-3 py-6 text-center text-muted-foreground">No templates mapped yet — every WhatsApp message is skipped until you add one.</td></tr>
              ) : templates.map((t, i) => (
                <tr key={t.eventKey} className="border-t align-top">
                  <td className="px-3 py-2">{eventByKey.get(t.eventKey)?.label ?? t.eventKey}<span className="block font-mono text-[11px] text-muted-foreground">{t.eventKey}</span></td>
                  <td className="px-3 py-2 font-mono text-xs">{t.templateName}</td>
                  <td className="px-3 py-2 font-mono text-xs">{t.languageCode}</td>
                  <td className="px-3 py-2">
                    {t.headerParams.length ? <span className="mb-1 block text-[11px] text-muted-foreground">Header: <span className="font-mono">{t.headerParams.join(', ')}</span></span> : null}
                    <VarChips names={t.bodyParams} />
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right">
                    {canManage ? (
                      <>
                        <Button size="sm" variant="ghost" disabled={save.isPending || draft !== null} onClick={() => setDraft({ index: i, eventKey: t.eventKey, templateName: t.templateName, languageCode: t.languageCode, bodyParams: [...t.bodyParams], headerParam: t.headerParams[0] ?? '' })}>Edit</Button>
                        <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" disabled={save.isPending || draft !== null} onClick={() => setConfirmRemove(i)}>Remove</Button>
                      </>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {confirmRemove !== null ? (
          <ConfirmRow
            text={`Remove the mapping for "${eventByKey.get(templates[confirmRemove]?.eventKey ?? '')?.label ?? ''}"? WhatsApp copies of that message will be skipped.`}
            confirmLabel="Remove mapping" busy={save.isPending} onCancel={() => setConfirmRemove(null)} onConfirm={() => void onRemove(confirmRemove)}
          />
        ) : null}

        {draft ? (
          <div className="space-y-3 rounded-lg border border-primary/40 p-3">
            <p className="text-[13px] font-semibold">{draft.index === null ? 'Add a mapping' : 'Edit mapping'}</p>
            <div className="grid gap-3 md:grid-cols-3">
              <Field label="Message type" htmlFor="wa-map-event">
                <select id="wa-map-event" className={FIELD} value={draft.eventKey} disabled={draft.index !== null}
                  onChange={(e) => setDraft({ ...draft, eventKey: e.target.value, bodyParams: draft.bodyParams.filter((v) => eventByKey.get(e.target.value)?.variables.includes(v)) })}>
                  <option value="">Select…</option>
                  {(draft.index === null ? unmapped : events).map((e) => <option key={e.key} value={e.key}>{e.label}</option>)}
                </select>
              </Field>
              <Field label="Approved template name" htmlFor="wa-map-name">
                <input id="wa-map-name" className={FIELD} spellCheck={false} placeholder="membership_expiring" value={draft.templateName} onChange={(e) => setDraft({ ...draft, templateName: e.target.value })} />
              </Field>
              <Field label="Language code" htmlFor="wa-map-lang">
                <input id="wa-map-lang" className={FIELD} spellCheck={false} placeholder="en" value={draft.languageCode} onChange={(e) => setDraft({ ...draft, languageCode: e.target.value })} />
              </Field>
            </div>
            <div className="space-y-2">
              <span className="text-xs font-medium">Body variables, in order</span>
              <VarChips names={draft.bodyParams} onRemove={(i) => setDraft({ ...draft, bodyParams: draft.bodyParams.filter((_, j) => j !== i) })} />
              <div className="flex flex-wrap items-center gap-2">
                <select aria-label="Variable to add" className={cn(FIELD, 'w-56')} value={addVar} disabled={!draftEvent} onChange={(e) => setAddVar(e.target.value)}>
                  <option value="">{draftEvent ? 'Choose a variable…' : 'Choose a message type first'}</option>
                  {draftEvent?.variables.map((v) => <option key={v} value={v}>{v}</option>)}
                </select>
                <Button type="button" size="sm" variant="outline" disabled={!addVar || draft.bodyParams.length >= 10} onClick={() => { setDraft({ ...draft, bodyParams: [...draft.bodyParams, addVar] }); setAddVar(''); }}>
                  <Plus className="size-3.5" aria-hidden /> Add as {`{{${draft.bodyParams.length + 1}}}`}
                </Button>
                <label className="ml-auto flex items-center gap-2 text-xs">
                  Header variable (optional)
                  <select className={cn(FIELD, 'w-40')} value={draft.headerParam} disabled={!draftEvent} onChange={(e) => setDraft({ ...draft, headerParam: e.target.value })}>
                    <option value="">None</option>
                    {draftEvent?.variables.map((v) => <option key={v} value={v}>{v}</option>)}
                  </select>
                </label>
              </div>
              <p className="text-[11px] text-muted-foreground"><b>title</b> / <b>message</b> = the gym&apos;s own rendered notification title and text; the rest are the event&apos;s values.</p>
            </div>
            {error ? <p className="text-xs text-destructive">{error}</p> : null}
            <div className="flex gap-2">
              <Button size="sm" onClick={() => void onSaveDraft()} disabled={!!error || save.isPending}>{save.isPending ? 'Saving…' : 'Save mapping'}</Button>
              <Button size="sm" variant="ghost" onClick={() => setDraft(null)} disabled={save.isPending}>Cancel</Button>
            </div>
          </div>
        ) : canManage && unmapped.length ? (
          <Button variant="outline" size="sm" onClick={() => setDraft(emptyDraft())} disabled={confirmRemove !== null}><Plus className="size-3.5" aria-hidden /> Add mapping</Button>
        ) : null}

        {unmapped.length ? (
          <p className="text-xs text-muted-foreground">Skipped on WhatsApp until mapped: {unmapped.map((e) => e.label).join(' · ')}</p>
        ) : null}
      </div>
    </Panel>
  );
}
