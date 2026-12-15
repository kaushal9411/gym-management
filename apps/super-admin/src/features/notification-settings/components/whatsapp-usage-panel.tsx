'use client';

import * as React from 'react';

import { Skeleton } from '@/components/ui/skeleton';
import { Panel } from '@/features/dashboard/components/ui';
import { FIELD } from '@/features/shell/components/page-kit';
import { ErrorNote } from '@/features/tenants/components/detail/tabs/_shared/kit';
import { cn } from '@/lib/utils';
import { useWhatsAppUsage } from '../hooks/use-whatsapp';

function currentMonth(): string {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

const COLS = [
  { key: 'sent', label: 'Sent', hint: 'Accepted by Meta' },
  { key: 'delivered', label: 'Delivered', hint: 'Reached the phone (incl. read)' },
  { key: 'read', label: 'Read', hint: 'Opened by the member' },
  { key: 'failed', label: 'Failed', hint: 'Rejected or undeliverable' },
  { key: 'skipped', label: 'Skipped', hint: 'No template, channel off or quota used' },
] as const;

/** Per-gym WhatsApp counts for one UTC month, straight from the gyms' Message Logs. Billing is not decided — counts only. */
export function WhatsAppUsagePanel() {
  const [month, setMonth] = React.useState(currentMonth);
  const q = useWhatsAppUsage(month);
  const fmt = (n: number) => n.toLocaleString('en-IN');

  return (
    <Panel
      title="WhatsApp usage by gym"
      hint="Message counts per gym for the selected month (UTC). Counting only — no charges are applied."
      right={<input type="month" aria-label="Month" className={cn(FIELD, 'h-8 w-40')} value={month} max={currentMonth()} onChange={(e) => e.target.value && setMonth(e.target.value)} />}
    >
      {q.isPending ? (
        <Skeleton className="h-40 w-full rounded-lg" />
      ) : q.isError || !q.data ? (
        <ErrorNote what="WhatsApp usage" message={q.error?.message} onRetry={() => void q.refetch()} />
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full min-w-[640px] text-[13px]">
            <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-semibold">Gym</th>
                {COLS.map((c) => <th key={c.key} className="px-3 py-2 text-right font-semibold" title={c.hint}>{c.label}</th>)}
                <th className="px-3 py-2 text-right font-semibold">Total</th>
              </tr>
            </thead>
            <tbody>
              {q.data.rows.length === 0 ? (
                <tr><td colSpan={COLS.length + 2} className="px-3 py-6 text-center text-muted-foreground">No WhatsApp messages in {q.data.month}.</td></tr>
              ) : q.data.rows.map((r) => (
                <tr key={r.tenantId} className="border-t">
                  <td className="px-3 py-2 font-medium">{r.tenantName}</td>
                  {COLS.map((c) => <td key={c.key} className="px-3 py-2 text-right tabular-nums">{fmt(r[c.key])}</td>)}
                  <td className="px-3 py-2 text-right font-semibold tabular-nums">{fmt(r.total)}</td>
                </tr>
              ))}
            </tbody>
            {q.data.rows.length > 0 ? (
              <tfoot className="border-t bg-muted/30 font-semibold">
                <tr>
                  <td className="px-3 py-2">All gyms</td>
                  {COLS.map((c) => <td key={c.key} className="px-3 py-2 text-right tabular-nums">{fmt(q.data.totals[c.key])}</td>)}
                  <td className="px-3 py-2 text-right tabular-nums">{fmt(q.data.totals.total)}</td>
                </tr>
              </tfoot>
            ) : null}
          </table>
        </div>
      )}
    </Panel>
  );
}
