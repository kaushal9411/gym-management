'use client';

import * as React from 'react';
import { toast } from 'sonner';

import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { LoadingButton } from '@/components/ui/loading-button';
import { toAuthServiceError } from '@/features/auth/services/api-client';
import { Banner, FieldError } from '@/features/communications/components/common';
import { useTenant } from '@/features/tenant/tenant-provider';
import { useResetNotificationTemplate, useUpdateNotificationTemplate } from '../hooks/use-notifications';
import { insertAtCursor, placeholderError, TITLE_MAX } from '../lib/template-text';
import type { NotificationChannel, NotificationTemplate } from '../types';
import { ResetToDefault, TemplateDialogShell, TEXTAREA_CLASS, VariableChips } from './template-dialog-parts';

const CHANNEL_OPTIONS: Array<{ value: NotificationChannel; label: string }> = [
  { value: 'IN_APP', label: 'In-App' },
  { value: 'EMAIL', label: 'Email' },
  { value: 'PUSH', label: 'Push' },
  { value: 'SMS', label: 'SMS' },
  { value: 'WHATSAPP', label: 'WhatsApp' },
];

/** Edits the gym's own email/app wording. Saved text is live at once (no approval, unlike WhatsApp). */
export function TemplateEditDialog({ template, onClose }: { template: NotificationTemplate | null; onClose: () => void }) {
  return (
    <TemplateDialogShell open={template !== null} onClose={onClose} eyebrow="Edit message" title={template?.label} description="Your changes apply immediately to every new message.">
      {template ? <EditForm key={template.type} template={template} onClose={onClose} /> : null}
    </TemplateDialogShell>
  );
}

function EditForm({ template, onClose }: { template: NotificationTemplate; onClose: () => void }) {
  const { platformName } = useTenant();
  const save = useUpdateNotificationTemplate();
  const reset = useResetNotificationTemplate();
  const [channels, setChannels] = React.useState<NotificationChannel[]>(template.channels);
  const [title, setTitle] = React.useState(template.titleTemplate);
  const [body, setBody] = React.useState(template.bodyTemplate);
  const [isActive, setIsActive] = React.useState(template.isActive);
  const titleRef = React.useRef<HTMLInputElement>(null);
  const bodyRef = React.useRef<HTMLTextAreaElement>(null);
  const lastField = React.useRef<'title' | 'body' | null>(null);

  const busy = save.isPending || reset.isPending;
  const serverError = save.error ?? reset.error;
  const titleError = !title.trim()
    ? 'Write a title.'
    : title.trim().length > TITLE_MAX
      ? `This title is too long. Use at most ${TITLE_MAX} characters.`
      : placeholderError(title, template.variables);
  const bodyError = !body.trim() ? 'Write a message.' : placeholderError(body, template.variables);
  const channelError = !template.alwaysOn && channels.length === 0 ? 'Choose at least one way to send this message.' : undefined;

  const insert = (token: string) => {
    if (lastField.current === 'title') setTitle(insertAtCursor(titleRef.current, title, token, false));
    else setBody(insertAtCursor(bodyRef.current, body, token, lastField.current === null));
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (titleError) return titleRef.current?.focus();
    if (bodyError) return bodyRef.current?.focus();
    if (channelError) return;
    reset.reset();
    save.mutate(
      { type: template.type, input: { channels, titleTemplate: title.trim(), bodyTemplate: body.trim(), isActive } },
      {
        onSuccess: () => {
          toast.success('Saved. New messages use this from now on.');
          onClose();
        },
      },
    );
  };

  const restoreDefault = () => {
    save.reset();
    reset.mutate(template.type, {
      onSuccess: () => {
        toast.success(`${template.label} now uses the ${platformName} default.`);
        onClose();
      },
    });
  };

  return (
    <div className="space-y-4 px-5 py-6 sm:px-6">
      <form onSubmit={submit} noValidate className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="templateTitle">Title</Label>
          <Input
            id="templateTitle"
            ref={titleRef}
            value={title}
            aria-invalid={!!titleError}
            aria-describedby={titleError ? 'templateTitle-error' : undefined}
            onFocus={() => (lastField.current = 'title')}
            onChange={(e) => setTitle(e.target.value)}
          />
          <FieldError id="templateTitle-error">{titleError}</FieldError>
        </div>
        <div className="space-y-2">
          <Label htmlFor="templateBody">Message</Label>
          <textarea
            id="templateBody"
            ref={bodyRef}
            value={body}
            rows={5}
            aria-invalid={!!bodyError}
            aria-describedby={bodyError ? 'templateBody-error' : undefined}
            onFocus={() => (lastField.current = 'body')}
            onChange={(e) => setBody(e.target.value)}
            className={TEXTAREA_CLASS}
          />
          <FieldError id="templateBody-error">{bodyError}</FieldError>
          <VariableChips names={template.variables} onInsert={insert} />
        </div>

        {template.alwaysOn ? (
          <p className="rounded-xl bg-muted/60 p-3 text-[13px] text-muted-foreground">This message is always sent because people need it. You can change its words, but you cannot switch it off.</p>
        ) : (
          <>
            <fieldset className="space-y-2" aria-describedby={channelError ? 'templateChannels-error' : undefined}>
              <legend className="text-sm font-medium">Send by</legend>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {CHANNEL_OPTIONS.map((opt) => (
                  <label key={opt.value} className="flex min-h-9 items-center gap-2 text-sm">
                    <Checkbox
                      id={`channel-${opt.value}`}
                      checked={channels.includes(opt.value)}
                      onCheckedChange={() => setChannels((prev) => (prev.includes(opt.value) ? prev.filter((c) => c !== opt.value) : [...prev, opt.value]))}
                    />
                    {opt.label}
                  </label>
                ))}
              </div>
              <FieldError id="templateChannels-error">{channelError}</FieldError>
              <p className="text-xs text-muted-foreground">The words used on WhatsApp are edited in the WhatsApp templates tab.</p>
            </fieldset>
            <label className="flex min-h-9 items-center gap-2 text-sm">
              <Checkbox id="templateActive" checked={isActive} onCheckedChange={(v) => setIsActive(v === true)} />
              Send this message
            </label>
          </>
        )}

        {serverError ? <Banner title="That did not work">{toAuthServiceError(serverError).message}</Banner> : null}
        <LoadingButton type="submit" className="w-full" loading={save.isPending} loadingText="Saving…" disabled={busy}>
          Save message
        </LoadingButton>
      </form>

      {template.textSource === 'GYM' ? (
        <ResetToDefault
          platformName={platformName}
          defaultTitle={template.defaultTitle}
          defaultText={template.defaultBody}
          note="This applies immediately. Your own text will be removed."
          loading={reset.isPending}
          disabled={busy}
          onConfirm={restoreDefault}
        />
      ) : null}
    </div>
  );
}
