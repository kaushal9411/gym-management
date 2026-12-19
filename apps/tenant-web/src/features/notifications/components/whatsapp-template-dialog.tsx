'use client';

import * as React from 'react';
import { toast } from 'sonner';

import { Label } from '@/components/ui/label';
import { LoadingButton } from '@/components/ui/loading-button';
import { toAuthServiceError } from '@/features/auth/services/api-client';
import { Banner, FieldError } from '@/features/communications/components/common';
import { useTenant } from '@/features/tenant/tenant-provider';
import { BUSINESS_TIMEZONE } from '@/lib/business-time';
import { cn } from '@/lib/utils';
import { useCancelWhatsAppRequest, useResetWhatsAppTemplate, useSubmitWhatsAppTemplate } from '../hooks/use-whatsapp-templates';
import { fillSamples, insertAtCursor, WHATSAPP_MAX, whatsAppTextError } from '../lib/template-text';
import type { WhatsAppTemplateItem } from '../types';
import { ResetToDefault, TemplateDialogShell, TEXTAREA_CLASS, VariableChips } from './template-dialog-parts';
import { WhatsAppStatusPills } from './whatsapp-template-card';

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: BUSINESS_TIMEZONE });

/** Edits one WhatsApp message. Nothing goes live from here: new wording is a request the platform team approves. */
export function WhatsAppTemplateDialog({ item, onClose }: { item: WhatsAppTemplateItem | null; onClose: () => void }) {
  return (
    <TemplateDialogShell
      open={item !== null}
      onClose={onClose}
      wide
      eyebrow="WhatsApp template"
      title={item?.label}
      description={
        item?.currentSource === 'NONE'
          ? 'WhatsApp needs every new text to be approved first. Until it is approved, nothing is sent on WhatsApp for this message.'
          : 'WhatsApp needs every new text to be approved first. Until it is approved, members keep getting your current message.'
      }
    >
      {item ? <EditForm key={item.eventKey} item={item} onClose={onClose} /> : null}
    </TemplateDialogShell>
  );
}

/** `item` is live query data: a background refetch updates the status but never the text being typed. */
function EditForm({ item, onClose }: { item: WhatsAppTemplateItem; onClose: () => void }) {
  const { platformName } = useTenant();
  const submitText = useSubmitWhatsAppTemplate();
  const cancel = useCancelWhatsAppRequest();
  const reset = useResetWhatsAppTemplate();
  const [text, setText] = React.useState(item.request?.bodyText ?? item.currentText ?? item.defaultText);
  // The prefilled text is not judged until the user edits it or presses send.
  const [showErrors, setShowErrors] = React.useState(false);
  const focused = React.useRef(false);
  const textRef = React.useRef<HTMLTextAreaElement>(null);

  const pending = item.request?.status === 'PENDING' ? item.request : null;
  const rejected = item.request?.status === 'REJECTED' ? item.request : null;
  const busy = submitText.isPending || cancel.isPending || reset.isPending;
  const serverError = submitText.error ?? cancel.error ?? reset.error;

  const trimmed = text.trim();
  const unchangedError =
    trimmed === pending?.bodyText.trim()
      ? 'This text is already waiting for approval. Change it before you send it again.'
      : trimmed === item.currentText?.trim()
        ? 'This is the message you send today. Change it before you send it for approval.'
        : undefined;
  const problem = unchangedError ?? whatsAppTextError(text, item);
  const error = showErrors ? problem : undefined;

  const change = (next: string) => {
    setText(next);
    setShowErrors(true);
  };

  const clearServerErrors = () => {
    submitText.reset();
    cancel.reset();
    reset.reset();
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setShowErrors(true);
    if (problem) {
      textRef.current?.focus();
      return;
    }
    clearServerErrors();
    submitText.mutate(
      { eventKey: item.eventKey, bodyText: trimmed },
      {
        onSuccess: () => {
          toast.success('Sent for approval.');
          onClose();
        },
      },
    );
  };

  const cancelRequest = () => {
    clearServerErrors();
    cancel.mutate(item.eventKey, {
      onSuccess: () => {
        toast.success(pending ? 'Request cancelled.' : 'Rejected text removed.');
        onClose();
      },
    });
  };

  const restoreDefault = () => {
    clearServerErrors();
    reset.mutate(item.eventKey, {
      onSuccess: () => {
        toast.success(`${item.label} now uses the ${platformName} default.`);
        onClose();
      },
    });
  };

  return (
    <div className="space-y-4 px-5 py-6 sm:px-6">
      <WhatsAppStatusPills item={item} />
      {pending ? (
        <Banner tone="info" title="Waiting for approval">
          Sent on {fmtDate(pending.submittedAt)}. If you send a new text now, it replaces this one.
        </Banner>
      ) : null}
      {rejected ? (
        <Banner title="This text was rejected">
          <p className="break-words">{rejected.reviewNote || 'No reason was given.'}</p>
          <p>Change the text and send it again.</p>
        </Banner>
      ) : null}

      <form onSubmit={submit} noValidate className="space-y-4">
        <div className="grid gap-5 md:grid-cols-2">
          <div className="min-w-0 space-y-2">
            <div className="flex items-baseline justify-between gap-2">
              <Label htmlFor="whatsappText">Message</Label>
              <span id="whatsappText-count" className={cn('text-xs tabular-nums', trimmed.length > WHATSAPP_MAX ? 'font-bold text-destructive' : 'text-muted-foreground')}>
                {trimmed.length} / {WHATSAPP_MAX}
              </span>
            </div>
            <textarea
              id="whatsappText"
              ref={textRef}
              value={text}
              rows={9}
              aria-invalid={!!error}
              aria-describedby={error ? 'whatsappText-count whatsappText-error' : 'whatsappText-count'}
              onFocus={() => (focused.current = true)}
              onChange={(e) => change(e.target.value)}
              className={TEXTAREA_CLASS}
            />
            <FieldError id="whatsappText-error">{error}</FieldError>
            <VariableChips
              names={item.variables.map((v) => v.name)}
              required={item.requiredVariables}
              onInsert={(token) => change(insertAtCursor(textRef.current, text, token, !focused.current))}
            />
          </div>
          <WhatsAppPreview text={fillSamples(trimmed, item.variables)} />
        </div>

        {serverError ? <Banner title="That did not work">{toAuthServiceError(serverError).message}</Banner> : null}
        <LoadingButton type="submit" className="w-full" loading={submitText.isPending} loadingText="Sending…" disabled={busy}>
          Send for approval
        </LoadingButton>
      </form>

      {item.request ? (
        <LoadingButton type="button" variant="outline" className="w-full" loading={cancel.isPending} loadingText="Please wait…" disabled={busy} onClick={cancelRequest}>
          {pending ? 'Cancel request' : 'Remove rejected text'}
        </LoadingButton>
      ) : null}
      {item.currentSource === 'GYM' ? (
        <ResetToDefault
          platformName={platformName}
          defaultText={item.defaultText}
          note="This applies immediately. To use your own text again, you will need a new approval."
          loading={reset.isPending}
          disabled={busy}
          onConfirm={restoreDefault}
        />
      ) : null}
    </div>
  );
}

/** Chat-bubble preview with sample values in place of the placeholders. */
function WhatsAppPreview({ text }: { text: string }) {
  return (
    <section aria-label="Preview" className="min-w-0 space-y-2">
      <p className="text-sm font-medium leading-none text-foreground/90">Preview</p>
      <div className="rounded-xl border bg-success/10 p-4">
        <div className="w-fit max-w-full rounded-2xl rounded-tl-sm border bg-card px-3.5 py-2.5 shadow-xs">
          <p className="mb-2 rounded-lg bg-muted/60 px-3 py-4 text-center text-xs text-muted-foreground">Your gym logo</p>
          <p className={cn('whitespace-pre-wrap break-words text-sm leading-relaxed', !text && 'text-muted-foreground')}>{text || 'Your message will show here.'}</p>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">Names, dates and amounts here are examples. Your logo, gym name and phone number come from Gym Settings.</p>
    </section>
  );
}
