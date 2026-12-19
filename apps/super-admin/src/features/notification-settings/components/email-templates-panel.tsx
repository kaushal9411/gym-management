'use client';

import * as React from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { toAdminServiceError } from '@/features/auth/services/api-client';
import { Chip, EmptyNote, Panel } from '@/features/dashboard/components/ui';
import { ConfirmRow } from '@/features/payments/components/pay-kit';
import { fmtDateTime } from '@/features/shell/components/page-kit';
import { ErrorNote } from '@/features/tenants/components/detail/tabs/_shared/kit';
import { useEmailTemplates, useResetEmailTemplate } from '../hooks/use-email-templates';
import type { EmailTemplate } from '../types';
import { EmailTemplateForm } from './email-template-form';
import { FormError } from './template-kit';

const gymsText = (n: number) => (n === 0 ? 'All gyms use this text' : `${n} ${n === 1 ? 'gym uses its' : 'gyms use their'} own text`);

/** Default email wording for every gym. A gym may replace the editable ones with its own text. */
export function EmailTemplatesPanel({ canManage }: { canManage: boolean }) {
  const q = useEmailTemplates();
  const reset = useResetEmailTemplate();
  /** One row open at a time, so an unsaved draft is never hidden behind another one. */
  const [open, setOpen] = React.useState<{ key: string; mode: 'edit' | 'reset' } | null>(null);

  if (q.isPending) return <Skeleton className="h-96 rounded-[14px]" />;
  if (!q.data) return <ErrorNote what="email templates" message={q.error?.message} onRetry={() => void q.refetch()} />;
  const { templates } = q.data;

  const onReset = async (t: EmailTemplate) => {
    try {
      await reset.mutateAsync(t.key);
      toast.success('The built-in text is used again.');
      setOpen(null);
    } catch {
      // Shown inline from reset.error.
    }
  };

  return (
    <Panel title="Email templates" right={<Chip tone="slate">{templates.filter((t) => t.isCustom).length} edited</Chip>}>
      <div className="space-y-3">
        <p className="text-xs text-muted-foreground">These emails go out for every gym. If a gym writes its own text, that gym&apos;s text is used instead. Changes apply from the next email.</p>
        {templates.length === 0 ? <EmptyNote>No email templates found.</EmptyNote> : (
          <ul className="divide-y rounded-lg border">
            {templates.map((t) => (
              <li key={t.key} className="p-3">
                <div className="flex flex-wrap items-start gap-3">
                  <div className="min-w-0 flex-1 basis-60 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-[13px] font-semibold">{t.label}</h3>
                      <Chip tone={t.isCustom ? 'blue' : 'slate'}>{t.isCustom ? 'Edited' : 'Default'}</Chip>
                    </div>
                    <p className="text-xs text-muted-foreground">{t.description}</p>
                    <p className="break-words text-[13px] font-medium">{t.subject}</p>
                    <p className="line-clamp-2 break-words text-[13px] text-muted-foreground">{t.body}</p>
                    <p className="text-xs text-muted-foreground">
                      {t.gymEditable ? gymsText(t.gymsCustomized) : 'Gyms cannot change this email.'}
                      {t.isCustom && t.updatedAt ? ` · Edited ${fmtDateTime(t.updatedAt)}` : ''}
                    </p>
                  </div>
                  {canManage ? (
                    <div className="flex gap-1">
                      <Button size="sm" variant="outline" aria-label={`Edit ${t.label}`} disabled={open !== null} onClick={() => setOpen({ key: t.key, mode: 'edit' })}>Edit</Button>
                      {t.isCustom ? (
                        <Button size="sm" variant="ghost" aria-label={`Reset to built-in: ${t.label}`} disabled={open !== null} onClick={() => { reset.reset(); setOpen({ key: t.key, mode: 'reset' }); }}>Reset to built-in</Button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
                {open?.key === t.key && open.mode === 'edit' ? <EmailTemplateForm template={t} onClose={() => setOpen(null)} /> : null}
                {open?.key === t.key && open.mode === 'reset' ? (
                  <div className="mt-3 space-y-2">
                    <ConfirmRow
                      text={`Remove your text and go back to the built-in one? Its subject is "${t.defaultSubject}".`}
                      confirmLabel="Reset to built-in" busy={reset.isPending} onCancel={() => setOpen(null)} onConfirm={() => void onReset(t)}
                    />
                    {reset.error ? <FormError>{toAdminServiceError(reset.error).message}</FormError> : null}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}
