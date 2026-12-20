'use client';

import * as React from 'react';
import { CheckCircle2, Copy, Send } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { LoadingButton } from '@/components/ui/loading-button';
import { toFinanceError, useCreatePaymentLink, useInvoiceList } from '@/features/finance/hooks/use-finance';
import type { PaymentLinkResult } from '@/features/finance/types';
import type { MemberDetail } from '@/features/members/types';
import { useCurrencySymbol } from '@/lib/currency';

import { formatMoney } from './detail-ui';

const listed = (parts: Array<string | false | null>) => parts.filter(Boolean).join(' and ');

interface SendPaymentLinkDialogProps {
  data: MemberDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * The one "Send payment link" window for a member. The API works out which dues the money is for, and sends an already open
 * link again instead of failing, so pressing the button twice is fine. One link settles one invoice — with several unpaid
 * invoices staff pick which one. The link stays on screen afterwards so it can be copied if a message does not arrive.
 */
export function SendPaymentLinkDialog({ data, open, onOpenChange }: SendPaymentLinkDialogProps) {
  // Pressing Done (or closing) after the link went out stamps the receipt; before that it simply goes back.
  const [stamp, setStamp] = React.useState<string | null>(null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent exitAs={stamp ? 'stamp' : 'none'} stampLabel={stamp ?? undefined}>
        {open ? <SendPaymentLinkBody data={data} onStamp={setStamp} onClose={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function SendPaymentLinkBody({ data, onStamp, onClose }: { data: MemberDetail; onStamp: (label: string | null) => void; onClose: () => void }) {
  const symbol = useCurrencySymbol();
  const createPaymentLink = useCreatePaymentLink();
  const invoices = useInvoiceList({ page: 1, limit: 50, memberId: data.id, sortBy: 'createdAt', sortDir: 'desc' });
  const unpaid = (invoices.data?.items ?? []).filter((i) => i.status === 'UNPAID' || i.status === 'PARTIALLY_PAID' || i.status === 'OVERDUE');
  const [pickedId, setPickedId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [result, setResult] = React.useState<PaymentLinkResult | null>(null);

  React.useEffect(() => {
    onStamp(result ? (result.notifiedEmail || result.notifiedSms ? 'Sent' : 'Ready') : null);
  }, [onStamp, result]);

  const picked = unpaid.length > 1 ? (unpaid.find((i) => i.id === pickedId) ?? unpaid[0]) : undefined;
  const amount = picked ? Number(picked.totalAmount) : Number(data.outstandingAmount);
  const channels = listed([data.email ? 'email' : null, data.phone ? 'SMS' : null]);

  const send = () => {
    setError(null);
    createPaymentLink.mutate(
      {
        memberId: data.id,
        invoiceId: picked?.id,
        branchId: data.branch.id,
        amount,
        notifyEmail: Boolean(data.email),
        notifySms: Boolean(data.phone),
      },
      { onSuccess: setResult, onError: (err) => setError(toFinanceError(err).message) },
    );
  };

  const copy = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.shortUrl);
      toast.success('Link copied.');
    } catch {
      toast.error('Could not copy. Select the link and copy it yourself.');
    }
  };

  if (result) {
    const sentBy = listed([result.notifiedEmail && 'email', result.notifiedSms && 'SMS']);
    return (
      <>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CheckCircle2 className="size-5" style={{ color: 'var(--success)' }} aria-hidden />
            {result.reused ? 'Payment link sent again' : 'Payment link ready'}
          </DialogTitle>
          <DialogDescription>
            {sentBy
              ? `Sent to ${data.name} by ${sentBy}. `
              : `The link is ready but the message could not be sent. Copy it and share it with ${data.name}. `}
            {result.reused ? 'This is the same link as before, so the member can only pay once.' : null}
          </DialogDescription>
        </DialogHeader>
        <div className="flex gap-2">
          <Input readOnly aria-label="Payment link" value={result.shortUrl} onFocus={(e) => e.currentTarget.select()} />
          <Button type="button" variant="outline" onClick={copy}>
            <Copy className="size-4" /> Copy
          </Button>
        </div>
        <div className="flex justify-end">
          <Button type="button" onClick={onClose}>
            Done
          </Button>
        </div>
      </>
    );
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Send payment link?</DialogTitle>
        <DialogDescription>
          {channels
            ? `Sends ${data.name} a payment link for ${formatMoney(symbol, amount)} by ${channels}.`
            : `${data.name} has no email or mobile number. Add one first, then send the link.`}
        </DialogDescription>
      </DialogHeader>
      {unpaid.length > 1 ? (
        <fieldset className="space-y-2">
          <legend className="mb-2 text-sm font-semibold">Which invoice should the member pay?</legend>
          {unpaid.map((invoice) => (
            <label key={invoice.id} className="flex cursor-pointer items-center gap-3 rounded-xl border p-3 text-sm has-[:checked]:border-primary">
              <input type="radio" name="linkInvoice" className="accent-primary" checked={picked?.id === invoice.id} onChange={() => setPickedId(invoice.id)} />
              <span className="min-w-0 flex-1 truncate">
                {invoice.invoiceNumber}
                <span className="text-muted-foreground"> · due {new Date(invoice.dueDate).toLocaleDateString()}</span>
              </span>
              <b className="tabular-nums">{formatMoney(symbol, invoice.totalAmount)}</b>
            </label>
          ))}
        </fieldset>
      ) : null}
      {error ? (
        <p role="alert" className="rounded-xl bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" disabled={createPaymentLink.isPending} onClick={onClose}>
          Cancel
        </Button>
        <LoadingButton type="button" disabled={!channels || invoices.isPending} loading={createPaymentLink.isPending} loadingText="Sending…" onClick={send}>
          <Send className="size-4" /> {error ? 'Try again' : 'Send link'}
        </LoadingButton>
      </div>
    </>
  );
}
