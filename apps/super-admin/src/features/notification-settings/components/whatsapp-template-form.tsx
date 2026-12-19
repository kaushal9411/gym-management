'use client';

import * as React from 'react';
import { Plus, X } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { FIELD, Field, TEXTAREA } from '@/features/shell/components/page-kit';
import { cn } from '@/lib/utils';
import { extractPlaceholders, LANGUAGE_CODE, LANGUAGE_CODE_ERROR, normalizeText, TEMPLATE_NAME, TEMPLATE_NAME_ERROR, toMetaBody, whatsAppTextError } from '../lib/template-text';
import type { WhatsAppEventDef, WhatsAppTemplateMapping } from '../types';
import { FormError, insertVariable, MetaDetails, VariableButtons } from './template-kit';

const LOGIN_OTP = 'LOGIN_OTP';

/** text = variables come from the message text; manual = older rows saved without text; otp = Meta fixes the wording. */
type Mode = 'text' | 'manual' | 'otp';

/** Numbered variables with the sample values to type in Meta. */
export function eventParams(event: WhatsAppEventDef, names: string[]) {
  return names.map((name, i) => ({ index: i + 1, name, sample: event.samples[name] ?? '' }));
}

function ManualVariables({ event, names, onChange }: { event: WhatsAppEventDef; names: string[]; onChange: (names: string[]) => void }) {
  const [pick, setPick] = React.useState('');
  return (
    <div className="space-y-2">
      <p className="text-xs font-semibold text-muted-foreground">Variables, in the same order as in Meta</p>
      {names.length ? (
        <div className="flex flex-wrap gap-1">
          {names.map((n, i) => (
            <span key={`${n}-${i}`} className="inline-flex items-center gap-1 rounded-md border bg-muted/40 px-1.5 py-0.5 font-mono text-[11px]">
              {`{{${i + 1}}} = ${n}`}
              <button
                type="button" aria-label={`Remove variable ${i + 1}, ${n}`} onClick={() => onChange(names.filter((_, j) => j !== i))}
                className="rounded text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="size-3" aria-hidden />
              </button>
            </span>
          ))}
        </div>
      ) : <p className="text-xs text-muted-foreground">No variables</p>}
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Variable to add" className={cn(FIELD, 'w-56')} value={pick} onChange={(e) => setPick(e.target.value)}>
          <option value="">Choose a variable…</option>
          {event.variables.map((v) => <option key={v} value={v}>{v}</option>)}
        </select>
        <Button type="button" size="sm" variant="outline" disabled={!pick || names.length >= 10} onClick={() => { onChange([...names, pick]); setPick(''); }}>
          <Plus className="size-3.5" aria-hidden /> Add as {`{{${names.length + 1}}}`}
        </Button>
      </div>
    </div>
  );
}

/** Add / edit one default WhatsApp template. `mapping` = the saved row, or null when setting the message up. */
export function WhatsAppTemplateForm({ event, mapping, busy, serverError, onSave, onCancel }: {
  event: WhatsAppEventDef;
  mapping: WhatsAppTemplateMapping | null;
  busy: boolean;
  serverError: string | null;
  onSave: (row: WhatsAppTemplateMapping) => void;
  onCancel: () => void;
}) {
  const [mode, setMode] = React.useState<Mode>(event.key === LOGIN_OTP ? 'otp' : mapping && !mapping.bodyText ? 'manual' : 'text');
  const [templateName, setTemplateName] = React.useState(mapping?.templateName ?? event.suggestedName);
  const [languageCode, setLanguageCode] = React.useState(mapping?.languageCode ?? 'en');
  const [bodyText, setBodyText] = React.useState(mapping ? (mapping.bodyText ?? '') : event.suggestedText);
  const [manualParams, setManualParams] = React.useState<string[]>(mapping?.bodyParams ?? []);
  const [headerParam, setHeaderParam] = React.useState(mapping?.headerParams[0] ?? '');
  const [logoHeader, setLogoHeader] = React.useState(event.key !== LOGIN_OTP && (mapping ? !!mapping.logoHeader : true));
  const textRef = React.useRef<HTMLTextAreaElement>(null);
  const touched = React.useRef(false);

  const bodyParams = mode === 'otp' ? ['code'] : mode === 'text' ? extractPlaceholders(bodyText) : manualParams;
  const nameError = TEMPLATE_NAME.test(templateName.trim()) ? null : TEMPLATE_NAME_ERROR;
  const langError = LANGUAGE_CODE.test(languageCode.trim()) ? null : LANGUAGE_CODE_ERROR;
  const textHeader = logoHeader ? '' : headerParam;
  const gymNameError = mode !== 'otp' && !bodyParams.includes('gymName') && textHeader !== 'gymName' ? 'Add {{gymName}} so members know which gym is writing.' : null;
  const textError = (mode === 'text' ? whatsAppTextError(bodyText, event.variables) : null) ?? gymNameError;

  const submit = () => onSave({
    eventKey: event.key,
    templateName: templateName.trim(),
    languageCode: languageCode.trim(),
    bodyParams,
    headerParams: mode !== 'otp' && textHeader ? [textHeader] : [],
    ...(logoHeader ? { logoHeader } : {}),
    ...(mode === 'text' ? { bodyText: normalizeText(bodyText) } : {}),
  });

  const fillNewVersion = () => {
    setMode('text');
    setTemplateName(event.suggestedName);
    setBodyText(event.suggestedText);
    setLogoHeader(true);
  };

  const id = `wa-${event.key}`;
  return (
    <div className="mt-3 space-y-4 rounded-lg border border-primary/40 p-3">
      <p className="text-xs text-muted-foreground">
        {mapping
          ? 'These details must be the same as the template approved in Meta. To change the wording, first change it in Meta, then enter the same text here as soon as Meta approves it.'
          : 'First create this template in Meta. Save it here after Meta shows it as Approved.'}
      </p>
      {mapping && !mapping.logoHeader && mode !== 'otp' && event.suggestedText ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/30 px-3 py-2">
          <p className="min-w-0 flex-1 basis-60 text-xs text-muted-foreground">This template has no gym logo. A new text with the logo and phone number is ready. Edit the template in Meta to match it, then save it here as soon as Meta approves the change.</p>
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={fillNewVersion}>Use the new version</Button>
        </div>
      ) : null}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="min-w-0 space-y-3">
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_8rem]">
            <Field label="Template name in Meta" htmlFor={`${id}-name`}>
              <input id={`${id}-name`} className={FIELD} spellCheck={false} autoComplete="off" value={templateName} disabled={busy} aria-invalid={!!nameError} onChange={(e) => setTemplateName(e.target.value)} />
              <FormError>{nameError}</FormError>
            </Field>
            <Field label="Language code" htmlFor={`${id}-lang`}>
              <input id={`${id}-lang`} className={FIELD} spellCheck={false} autoComplete="off" value={languageCode} disabled={busy} aria-invalid={!!langError} onChange={(e) => setLanguageCode(e.target.value)} />
              <FormError>{langError}</FormError>
            </Field>
          </div>

          {mode === 'text' ? (
            <>
              <Field label="Message text" htmlFor={`${id}-text`} hint={`${bodyText.length} of 900 characters`}>
                <textarea
                  ref={textRef} id={`${id}-text`} rows={6} className={TEXTAREA} value={bodyText} disabled={busy}
                  aria-invalid={!!textError} aria-describedby={textError ? `${id}-text-error` : undefined}
                  onFocus={() => { touched.current = true; }} onChange={(e) => setBodyText(e.target.value)}
                />
                <FormError id={`${id}-text-error`}>{textError}</FormError>
              </Field>
              <VariableButtons names={event.variables} disabled={busy} onInsert={(n) => insertVariable(textRef.current, bodyText, n, touched.current, setBodyText)} />
            </>
          ) : mode === 'manual' ? (
            <>
              <p className="rounded-lg border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">This template was saved without its text, so gyms cannot see the wording. Add the exact text from Meta to show it to them.</p>
              <ManualVariables event={event} names={manualParams} onChange={setManualParams} />
              <FormError>{textError}</FormError>
            </>
          ) : null}

          {mode !== 'otp' ? (
            <label className="flex items-start gap-2 text-[13px]">
              <input type="checkbox" className="mt-0.5 size-4 accent-primary" checked={logoHeader} disabled={busy} onChange={(e) => setLogoHeader(e.target.checked)} />
              <span>
                Gym logo at the top
                <span className="block text-xs text-muted-foreground">Tick this only if the template in Meta has an image header. If Meta can be checked, this is corrected for you when you save.</span>
              </span>
            </label>
          ) : null}
          {!logoHeader && (mode === 'manual' || (mode === 'text' && headerParam)) ? (
            <Field label="Variable in the header (optional)" htmlFor={`${id}-header`}>
              <select id={`${id}-header`} className={FIELD} value={headerParam} disabled={busy} onChange={(e) => setHeaderParam(e.target.value)}>
                <option value="">None</option>
                {event.variables.map((v) => <option key={v} value={v}>{v}</option>)}
              </select>
            </Field>
          ) : null}
          {mapping && !mapping.bodyText && mode !== 'otp' ? (
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setMode(mode === 'manual' ? 'text' : 'manual')}>
              {mode === 'manual' ? 'Add the message text' : 'Choose variables by hand instead'}
            </Button>
          ) : null}
        </div>

        <MetaDetails
          logoHeader={logoHeader} what={event.label} templateName={templateName.trim()} category={event.category}
          metaBody={mode === 'text' ? toMetaBody(bodyText) : ''} params={eventParams(event, bodyParams)}
        />
      </div>
      <FormError>{serverError}</FormError>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={submit} disabled={!!nameError || !!langError || !!textError || busy}>{busy ? 'Saving…' : 'Save template'}</Button>
        <Button size="sm" variant="ghost" onClick={onCancel} disabled={busy}>Cancel</Button>
      </div>
    </div>
  );
}
