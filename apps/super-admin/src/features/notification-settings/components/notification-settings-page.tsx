'use client';

import * as React from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';

import { useHasPermission } from '@/features/auth/hooks/use-auth';
import { BackLink, Banner } from '@/features/payments/components/pay-kit';
import { TabBar } from '@/features/tenants/components/detail/shell/tab-bar';
import { useWhatsAppRequests } from '../hooks/use-whatsapp';
import { ConnectionsTab } from './connections-tab';
import { EmailTemplatesPanel } from './email-templates-panel';
import { WhatsAppRequestsPanel } from './whatsapp-requests-panel';
import { WhatsAppTemplatesPanel } from './whatsapp-templates-panel';

const TAB_IDS = ['connections', 'email', 'whatsapp', 'requests'] as const;
type TabId = (typeof TAB_IDS)[number];

export function NotificationSettingsPage() {
  const canManage = useHasPermission('notification-settings:manage');
  const router = useRouter();
  const pathname = usePathname();
  const raw = useSearchParams().get('tab');
  const tab: TabId = TAB_IDS.find((t) => t === raw) ?? 'connections';
  const pendingCount = useWhatsAppRequests('PENDING').data?.pendingCount;

  // A tab loads on first visit and then stays mounted (hidden), so unsaved text survives switching tabs.
  const [visited, setVisited] = React.useState<TabId[]>([tab]);
  if (!visited.includes(tab)) setVisited([...visited, tab]);

  const content: Record<TabId, React.ReactNode> = {
    connections: <ConnectionsTab canManage={canManage} />,
    email: <EmailTemplatesPanel canManage={canManage} />,
    whatsapp: <WhatsAppTemplatesPanel canManage={canManage} />,
    requests: <WhatsAppRequestsPanel canManage={canManage} pendingCount={pendingCount} />,
  };

  return (
    <div className="mx-auto max-w-[1600px] space-y-4">
      <BackLink href="/settings">Back to Settings</BackLink>
      <Banner>
        <h1 className="text-2xl font-bold tracking-tight">Notifications &amp; templates</h1>
        <p className="mt-0.5 text-[13px] text-teal-100">Connect Email, SMS and WhatsApp, write the default messages all gyms use, and approve gyms&apos; own WhatsApp texts. Each gym&apos;s channels and limits are set on its own page under Tenants.</p>
      </Banner>
      <TabBar
        label="Notification sections" idPrefix="notif" active={tab}
        onChange={(id) => router.replace(id === 'connections' ? pathname : `${pathname}?tab=${id}`, { scroll: false })}
        tabs={[
          { id: 'connections', label: 'Connections' },
          { id: 'email', label: 'Email templates' },
          { id: 'whatsapp', label: 'WhatsApp templates' },
          { id: 'requests', label: 'Gym requests', badge: pendingCount },
        ]}
      />
      {TAB_IDS.map((id) => (
        <div key={id} id={`notif-panel-${id}`} role="tabpanel" aria-labelledby={`notif-tab-${id}`} hidden={id !== tab}>
          {visited.includes(id) ? content[id] : null}
        </div>
      ))}
    </div>
  );
}
