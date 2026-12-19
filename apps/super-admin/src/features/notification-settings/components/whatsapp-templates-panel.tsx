'use client';

import * as React from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { toAdminServiceError } from '@/features/auth/services/api-client';
import { Chip, EmptyNote, Panel } from '@/features/dashboard/components/ui';
import { ConfirmRow, CopyButton } from '@/features/payments/components/pay-kit';
import { ErrorNote } from '@/features/tenants/components/detail/tabs/_shared/kit';
import { useSaveWhatsAppTemplates, useWhatsAppTemplates } from '../hooks/use-whatsapp';
import { extractPlaceholders, toMetaBody } from '../lib/template-text';
import type { WhatsAppEventDef, WhatsAppTemplateMapping } from '../types';
import { CategoryChip, FormError, MetaDetails } from './template-kit';
import { eventParams, WhatsAppTemplateForm } from './whatsapp-template-form';

/** Saved row whose message type the server no longer lists: still shown, so it can be removed. */
const missingEvent = (key: string): WhatsAppEventDef => ({ key, label: key, group: 'event', variables: [], suggestedName: '', suggestedText: '', category: 'UTILITY', samples: {} });

function NotSetUpDetails({ event }: { event: WhatsAppEventDef }) {
  const names = event.category === 'AUTHENTICATION' ? ['code'] : extractPlaceholders(event.suggestedText);
  return (
    <details className="mt-2">
      <summary className="w-fit cursor-pointer rounded-sm text-xs font-medium text-primary outline-none focus-visible:ring-2 focus-visible:ring-ring">Name, category, header and samples for Meta</summary>
      <div className="mt-2">
        <MetaDetails logoHeader={event.category !== 'AUTHENTICATION'} what={event.label} templateName={event.suggestedName} category={event.category} metaBody={toMetaBody(event.suggestedText)} params={eventParams(event, names)} />
      </div>
    </details>
  );
}

/**
 * Default WhatsApp templates: message type -> approved Meta template. Meta only delivers business-initiated messages
 * as approved templates, so a type without a row here is SKIPPED (recorded in the gym's Message Log), never sent as free text.
 */
export function WhatsAppTemplatesPanel({ canManage }: { canManage: boolean }) {
  const q = useWhatsAppTemplates();
  const save = useSaveWhatsAppTemplates();
  const [open, setOpen] = React.useState<{ key: string; mode: 'edit' | 'remove' } | null>(null);

  if (q.isPending) return <Skeleton className="h-96 rounded-[14px]" />;
  if (!q.data) return <ErrorNote what="WhatsApp templates" message={q.error?.message} onRetry={() => void q.refetch()} />;

  const { templates, events } = q.data;
  const eventByKey = new Map(events.map((e) => [e.key, e]));
  const savedKeys = new Set(templates.map((t) => t.eventKey));
  const notSetUp = events.filter((e) => !savedKeys.has(e.key));
  const serverError = save.error ? toAdminServiceError(save.error).message : null;

  const openRow = (key: string, mode: 'edit' | 'remove') => { save.reset(); setOpen({ key, mode }); };
  const persist = async (next: WhatsAppTemplateMapping[], okMessage: string) => {
    try {
      await save.mutateAsync(next);
      toast.success(okMessage);
      setOpen(null);
    } catch {
      // Shown inline from save.error.
    }
  };
  const onSave = (row: WhatsAppTemplateMapping) =>
    void persist(savedKeys.has(row.eventKey) ? templates.map((t) => (t.eventKey === row.eventKey ? row : t)) : [...templates, row], 'WhatsApp template saved.');
  const isOpen = (key: string, mode: 'edit' | 'remove') => open?.key === key && open.mode === mode;
  const form = (event: WhatsAppEventDef, mapping: WhatsAppTemplateMapping | null) => (
    <WhatsAppTemplateForm event={event} mapping={mapping} busy={save.isPending} serverError={serverError} onSave={onSave} onCancel={() => setOpen(null)} />
  );

  return (
    <div className="space-y-4">
      <Panel title="WhatsApp default templates" right={<Chip tone={notSetUp.length ? 'amber' : 'green'}>{events.length - notSetUp.length} of {events.length} set up</Chip>}>
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground">Every gym uses these, unless you approved that gym&apos;s own text. Each one must first be created and approved in Meta (WhatsApp Manager &gt; Message templates). The logo, name and phone number are filled in for each gym.</p>
          {templates.length === 0 ? <EmptyNote>No template is set up yet, so gyms send nothing on WhatsApp. Start with the list below.</EmptyNote> : (
            <ul className="divide-y rounded-lg border">
              {templates.map((t) => {
                const event = eventByKey.get(t.eventKey) ?? missingEvent(t.eventKey);
                return (
                  <li key={t.eventKey} className="p-3">
                    <div className="flex flex-wrap items-start gap-3">
                      <div className="min-w-0 flex-1 basis-60 space-y-1.5">
                        <h3 className="text-[13px] font-semibold">{event.label}</h3>
                        <p className="break-all font-mono text-xs text-muted-foreground">{t.templateName} · {t.languageCode}</p>
                        {t.bodyText ? (
                          <p className="whitespace-pre-wrap break-words text-[13px]">{t.bodyText}</p>
                        ) : event.category === 'AUTHENTICATION' ? (
                          <p className="text-[13px] text-muted-foreground">Meta writes the text of this message.</p>
                        ) : (
                          <p className="text-[13px] text-amber-800 dark:text-amber-300">Message text not added yet. Gyms cannot see the wording.</p>
                        )}
                        <p className="break-words font-mono text-[11px] text-muted-foreground">
                          {t.logoHeader ? 'Header: gym logo · ' : ''}
                          {t.headerParams.length ? `Header: ${t.headerParams.join(', ')} · ` : ''}
                          {t.bodyParams.length ? t.bodyParams.map((n, i) => `{{${i + 1}}} = ${n}`).join(', ') : 'No variables'}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1">
                        {t.bodyText ? <CopyButton value={toMetaBody(t.bodyText)} label={`text for Meta: ${event.label}`} showText="Copy text for Meta" /> : null}
                        {canManage ? (
                          <>
                            <Button size="sm" variant="ghost" aria-label={`Edit ${event.label}`} disabled={open !== null || !eventByKey.has(t.eventKey)} onClick={() => openRow(t.eventKey, 'edit')}>Edit</Button>
                            <Button size="sm" variant="ghost" aria-label={`Remove ${event.label}`} className="text-destructive hover:text-destructive" disabled={open !== null} onClick={() => openRow(t.eventKey, 'remove')}>Remove</Button>
                          </>
                        ) : null}
                      </div>
                    </div>
                    {isOpen(t.eventKey, 'edit') ? form(event, t) : null}
                    {isOpen(t.eventKey, 'remove') ? (
                      <div className="mt-3 space-y-2">
                        <ConfirmRow
                          text={`Remove the template for "${event.label}"? Gyms without their own approved text will stop sending this message on WhatsApp.`}
                          confirmLabel="Remove template" busy={save.isPending} onCancel={() => setOpen(null)}
                          onConfirm={() => void persist(templates.filter((x) => x.eventKey !== t.eventKey), 'WhatsApp template removed.')}
                        />
                        <FormError>{serverError}</FormError>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </Panel>

      {notSetUp.length ? (
        <Panel title="Not set up - gyms send nothing" right={<Chip tone="amber">{notSetUp.length}</Chip>} index={1}>
          <div className="space-y-3">
            <p className="text-xs text-muted-foreground">For each message: copy the text, create the template in Meta, wait until Meta shows it as Approved, then click Set up.</p>
            <ul className="divide-y rounded-lg border">
              {notSetUp.map((e) => (
                <li key={e.key} className="p-3">
                  <div className="flex flex-wrap items-start gap-3">
                    <div className="min-w-0 flex-1 basis-60 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-[13px] font-semibold">{e.label}</h3>
                        <CategoryChip category={e.category} />
                      </div>
                      <p className="whitespace-pre-wrap break-words text-[13px] text-muted-foreground">{e.suggestedText || 'Meta writes the text of this message.'}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1">
                      {e.suggestedText ? <CopyButton value={toMetaBody(e.suggestedText)} label={`text for Meta: ${e.label}`} showText="Copy text for Meta" /> : null}
                      {canManage ? <Button size="sm" variant="outline" aria-label={`Set up ${e.label}`} disabled={open !== null} onClick={() => openRow(e.key, 'edit')}>Set up</Button> : null}
                    </div>
                  </div>
                  {isOpen(e.key, 'edit') ? form(e, null) : <NotSetUpDetails event={e} />}
                </li>
              ))}
            </ul>
          </div>
        </Panel>
      ) : null}
    </div>
  );
}
