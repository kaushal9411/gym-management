'use client';

import * as React from 'react';
import Link from 'next/link';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { toAdminServiceError } from '@/features/auth/services/api-client';
import { Chip } from '@/features/dashboard/components/ui';
import { ConfirmRow, LINK } from '@/features/payments/components/pay-kit';
import { FIELD, Field, fmtDateTime, TEXTAREA } from '@/features/shell/components/page-kit';
import { statusLabel } from '@/features/tenants/components/detail/tabs/_shared/kit';
import { useApproveWhatsAppRequest, useRejectWhatsAppRequest, useRevokeWhatsAppRequest } from '../hooks/use-whatsapp';
import { LANGUAGE_CODE, LANGUAGE_CODE_ERROR, TEMPLATE_NAME, TEMPLATE_NAME_ERROR } from '../lib/template-text';
import type { WhatsAppTemplateRequest } from '../types';
import { FormError, MetaDetails, TextBox } from './template-kit';

const REASON_MAX = 500;

interface ActionProps {
  request: WhatsAppTemplateRequest;
  onClose: () => void;
}

function ApproveForm({ request, onClose }: ActionProps) {
  const approve = useApproveWhatsAppRequest();
  const [templateName, setTemplateName] = React.useState(request.suggestedTemplateName);
  const [languageCode, setLanguageCode] = React.useState('en');
  const nameError = TEMPLATE_NAME.test(templateName.trim()) ? null : TEMPLATE_NAME_ERROR;
  const langError = LANGUAGE_CODE.test(languageCode.trim()) ? null : LANGUAGE_CODE_ERROR;

  const submit = async () => {
    try {
      await approve.mutateAsync({ id: request.id, templateName: templateName.trim(), languageCode: languageCode.trim() });
      toast.success(`Approved. ${request.tenantName} now sends its own text.`);
      onClose();
    } catch {
      // Shown inline from approve.error.
    }
  };

  return (
    <div className="space-y-3 rounded-lg border border-primary/40 p-3">
      <p className="text-[13px]">Create this template in Meta first. Approve here only after Meta shows it as Approved.</p>
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_8rem]">
        <Field label="Template name in Meta" htmlFor={`approve-name-${request.id}`}>
          <input id={`approve-name-${request.id}`} className={FIELD} spellCheck={false} autoComplete="off" value={templateName} disabled={approve.isPending} aria-invalid={!!nameError} onChange={(e) => setTemplateName(e.target.value)} />
          <FormError>{nameError}</FormError>
        </Field>
        <Field label="Language code" htmlFor={`approve-lang-${request.id}`}>
          <input id={`approve-lang-${request.id}`} className={FIELD} spellCheck={false} autoComplete="off" value={languageCode} disabled={approve.isPending} aria-invalid={!!langError} onChange={(e) => setLanguageCode(e.target.value)} />
          <FormError>{langError}</FormError>
        </Field>
      </div>
      {approve.error ? <FormError>{toAdminServiceError(approve.error).message}</FormError> : null}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => void submit()} disabled={!!nameError || !!langError || approve.isPending}>{approve.isPending ? 'Checking…' : 'Approve'}</Button>
        <Button size="sm" variant="ghost" onClick={onClose} disabled={approve.isPending}>Cancel</Button>
      </div>
    </div>
  );
}

function RejectForm({ request, onClose }: ActionProps) {
  const reject = useRejectWhatsAppRequest();
  const [reason, setReason] = React.useState('');

  const submit = async () => {
    try {
      await reject.mutateAsync({ id: request.id, reason: reason.trim() });
      toast.success(`Rejected. ${request.tenantName} can see your reason.`);
      onClose();
    } catch {
      // Shown inline from reject.error.
    }
  };

  return (
    <div className="space-y-3 rounded-lg border border-primary/40 p-3">
      <Field label="Reason (the gym will see this)" htmlFor={`reject-${request.id}`} hint={`Required. ${reason.length} of ${REASON_MAX} characters`}>
        <textarea
          id={`reject-${request.id}`} rows={3} required maxLength={REASON_MAX} className={TEXTAREA} placeholder="For example: Meta does not allow offers in this message."
          value={reason} disabled={reject.isPending} onChange={(e) => setReason(e.target.value)}
        />
      </Field>
      {reject.error ? <FormError>{toAdminServiceError(reject.error).message}</FormError> : null}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="destructive" onClick={() => void submit()} disabled={!reason.trim() || reject.isPending}>{reject.isPending ? 'Rejecting…' : 'Reject request'}</Button>
        <Button size="sm" variant="ghost" onClick={onClose} disabled={reject.isPending}>Cancel</Button>
      </div>
    </div>
  );
}

function RevokeConfirm({ request, onClose }: ActionProps) {
  const revoke = useRevokeWhatsAppRequest();

  const submit = async () => {
    try {
      await revoke.mutateAsync(request.id);
      toast.success(`${request.tenantName} is back on the default template.`);
      onClose();
    } catch {
      // Shown inline from revoke.error.
    }
  };

  return (
    <div className="space-y-2">
      <ConfirmRow
        text={`Stop using ${request.tenantName}'s own text for this message? The gym goes back to the default template.`}
        confirmLabel="Stop using it" busy={revoke.isPending} onCancel={onClose} onConfirm={() => void submit()}
      />
      {revoke.error ? <FormError>{toAdminServiceError(revoke.error).message}</FormError> : null}
    </div>
  );
}

export function WhatsAppRequestCard({ request: r, canManage }: { request: WhatsAppTemplateRequest; canManage: boolean }) {
  const [action, setAction] = React.useState<'approve' | 'reject' | 'revoke' | null>(null);
  const close = () => setAction(null);

  return (
    <li className="space-y-3 rounded-lg border p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="break-words text-sm font-semibold"><Link href={`/tenants/${r.tenantId}`} className={LINK}>{r.tenantName}</Link></h3>
          <p className="text-[13px]">{r.eventLabel}</p>
          <p className="text-xs text-muted-foreground">Sent {fmtDateTime(r.submittedAt)}{r.submittedByName ? ` by ${r.submittedByName}` : ''}</p>
        </div>
        <Chip tone={r.status === 'APPROVED' ? 'green' : r.status === 'PENDING' ? 'amber' : r.status === 'REJECTED' ? 'red' : 'slate'}>{statusLabel(r.status)}</Chip>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <TextBox label="Text the gym wants">{r.bodyText}</TextBox>
        <TextBox label="What the gym sends today">{r.currentText ?? 'No text to show. Either nothing is sent, or the default template was saved without its text.'}</TextBox>
      </div>

      {r.status === 'PENDING' ? (
        <MetaDetails logoHeader what={`${r.tenantName}, ${r.eventLabel}`} templateName={r.suggestedTemplateName} category={r.category} metaBody={r.metaBody} params={r.params} />
      ) : (
        <p className="break-words text-xs text-muted-foreground">
          {statusLabel(r.status)} {fmtDateTime(r.reviewedAt)}
          {r.templateName ? <> · Meta template <span className="break-all font-mono">{r.templateName}</span> ({r.languageCode})</> : null}
        </p>
      )}
      {r.reviewNote ? <TextBox label="Reason given to the gym">{r.reviewNote}</TextBox> : null}

      {canManage && action === null ? (
        <div className="flex flex-wrap gap-2">
          {r.status === 'PENDING' ? (
            <>
              <Button size="sm" onClick={() => setAction('approve')}>Approve</Button>
              <Button size="sm" variant="outline" onClick={() => setAction('reject')}>Reject</Button>
            </>
          ) : r.status === 'APPROVED' ? <Button size="sm" variant="outline" onClick={() => setAction('revoke')}>Stop using this text</Button> : null}
        </div>
      ) : null}
      {action === 'approve' ? <ApproveForm request={r} onClose={close} /> : null}
      {action === 'reject' ? <RejectForm request={r} onClose={close} /> : null}
      {action === 'revoke' ? <RevokeConfirm request={r} onClose={close} /> : null}
    </li>
  );
}
