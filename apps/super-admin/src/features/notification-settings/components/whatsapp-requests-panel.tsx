'use client';

import * as React from 'react';

import { Skeleton } from '@/components/ui/skeleton';
import { EmptyNote, Panel } from '@/features/dashboard/components/ui';
import { CountChips, ErrorNote } from '@/features/tenants/components/detail/tabs/_shared/kit';
import { useWhatsAppRequests } from '../hooks/use-whatsapp';
import type { WhatsAppRequestFilter } from '../types';
import { WhatsAppRequestCard } from './whatsapp-request-card';

const EMPTY: Record<WhatsAppRequestFilter, string> = {
  PENDING: 'No requests are waiting. When a gym changes a WhatsApp message, it shows here.',
  APPROVED: 'No gym is using its own WhatsApp text.',
  REJECTED: 'No rejected requests.',
};

/** Gyms' own WhatsApp wording: the super admin creates it in Meta, then approves it here. */
export function WhatsAppRequestsPanel({ canManage, pendingCount }: { canManage: boolean; pendingCount?: number }) {
  const [status, setStatus] = React.useState<WhatsAppRequestFilter>('PENDING');
  const q = useWhatsAppRequests(status);

  return (
    <Panel title="Gym requests">
      <div className="space-y-3">
        <p className="text-xs text-muted-foreground">Gyms that want their own WhatsApp text send it here. Until you approve, the gym keeps sending its current message.</p>
        <CountChips
          label="Show requests" value={status} onChange={setStatus}
          options={[{ value: 'PENDING', label: 'Pending', count: pendingCount }, { value: 'APPROVED', label: 'Approved' }, { value: 'REJECTED', label: 'Rejected' }]}
        />
        {q.isPending ? (
          <Skeleton className="h-64 rounded-lg" />
        ) : !q.data ? (
          <ErrorNote what="gym requests" message={q.error?.message} onRetry={() => void q.refetch()} />
        ) : q.data.items.length === 0 ? (
          <EmptyNote>{EMPTY[status]}</EmptyNote>
        ) : (
          <ul className="space-y-3">{q.data.items.map((r) => <WhatsAppRequestCard key={r.id} request={r} canManage={canManage} />)}</ul>
        )}
      </div>
    </Panel>
  );
}
