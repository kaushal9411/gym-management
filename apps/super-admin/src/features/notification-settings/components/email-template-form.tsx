'use client';

import * as React from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { toAdminServiceError } from '@/features/auth/services/api-client';
import { FIELD, Field, TEXTAREA } from '@/features/shell/components/page-kit';
import { useSaveEmailTemplate } from '../hooks/use-email-templates';
import { fillPlaceholders, normalizeText, placeholderError, sampleValue } from '../lib/template-text';
import type { EmailTemplate } from '../types';
import { FormError, insertVariable, VariableButtons } from './template-kit';

const SUBJECT_MAX = 200;
const BODY_MAX = 4000;

function fieldError(text: string, what: string, max: number, variables: string[]): string | null {
  const clean = normalizeText(text);
  if (!clean) return `Write the ${what}.`;
  if (clean.length > max) return `Keep the ${what} to ${max} characters or less.`;
  return placeholderError(clean, variables);
}

export function EmailTemplateForm({ template, onClose }: { template: EmailTemplate; onClose: () => void }) {
  const save = useSaveEmailTemplate();
  const [subject, setSubject] = React.useState(template.subject);
  const [body, setBody] = React.useState(template.body);
  const subjectRef = React.useRef<HTMLInputElement>(null);
  const bodyRef = React.useRef<HTMLTextAreaElement>(null);
  /** Field clicked last: variables go there. Null until one is clicked (then: end of the message). */
  const lastField = React.useRef<'subject' | 'body' | null>(null);

  const subjectError = fieldError(subject, 'subject', SUBJECT_MAX, template.variables);
  const bodyError = fieldError(body, 'message', BODY_MAX, template.variables);
  const dirty = normalizeText(subject) !== template.subject || normalizeText(body) !== template.body;
  const preview = (text: string) => fillPlaceholders(text, sampleValue);

  const onInsert = (name: string) => {
    if (lastField.current === 'subject') insertVariable(subjectRef.current, subject, name, true, setSubject);
    else insertVariable(bodyRef.current, body, name, lastField.current === 'body', setBody);
  };

  const onSave = async () => {
    try {
      await save.mutateAsync({ key: template.key, subject: normalizeText(subject), body: normalizeText(body) });
      toast.success('Email template saved. It is used from the next email.');
      onClose();
    } catch {
      // Shown inline from save.error.
    }
  };

  const id = `email-${template.key}`;
  return (
    <div className="mt-3 space-y-4 rounded-lg border border-primary/40 p-3">
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="min-w-0 space-y-3">
          <Field label="Subject" htmlFor={`${id}-subject`}>
            <input
              ref={subjectRef} id={`${id}-subject`} className={FIELD} value={subject} disabled={save.isPending}
              aria-invalid={!!subjectError} aria-describedby={subjectError ? `${id}-subject-error` : undefined}
              onFocus={() => { lastField.current = 'subject'; }} onChange={(e) => setSubject(e.target.value)}
            />
            <FormError id={`${id}-subject-error`}>{subjectError}</FormError>
          </Field>
          <Field label="Message" htmlFor={`${id}-body`} hint={`${body.length} of ${BODY_MAX} characters. Plain text only.`}>
            <textarea
              ref={bodyRef} id={`${id}-body`} rows={9} className={TEXTAREA} value={body} disabled={save.isPending}
              aria-invalid={!!bodyError} aria-describedby={bodyError ? `${id}-body-error` : undefined}
              onFocus={() => { lastField.current = 'body'; }} onChange={(e) => setBody(e.target.value)}
            />
            <FormError id={`${id}-body-error`}>{bodyError}</FormError>
          </Field>
          <VariableButtons names={template.variables} onInsert={onInsert} disabled={save.isPending} />
        </div>
        <section aria-label="Email preview" className="min-w-0 space-y-1.5">
          <p className="text-xs font-semibold text-muted-foreground">Preview with sample values</p>
          <div className="space-y-2 rounded-lg border bg-muted/30 p-4">
            <p className="break-words text-sm font-semibold">{preview(subject)}</p>
            <p className="whitespace-pre-wrap break-words text-[13px]">{preview(body)}</p>
          </div>
          <p className="text-xs text-muted-foreground">The gym logo, gym name, phone number, email, buttons and details table are added to the email automatically.</p>
        </section>
      </div>
      {save.error ? <FormError>{toAdminServiceError(save.error).message}</FormError> : null}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => void onSave()} disabled={!dirty || !!subjectError || !!bodyError || save.isPending}>{save.isPending ? 'Saving…' : 'Save template'}</Button>
        <Button size="sm" variant="ghost" onClick={onClose} disabled={save.isPending}>Cancel</Button>
      </div>
    </div>
  );
}
