'use client';

import * as React from 'react';
import { AlertTriangle, MessageCircle } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Banner } from '@/features/communications/components/common';
import { ChartCard, EmptyState, SkeletonBlock } from '@/features/reports/components/ui';
import { useWhatsAppTemplates } from '../hooks/use-whatsapp-templates';
import type { WhatsAppTemplateItem } from '../types';
import { WhatsAppChannelSwitch } from './whatsapp-channel-switch';
import { WhatsAppTemplateCard } from './whatsapp-template-card';
import { WhatsAppTemplateDialog } from './whatsapp-template-dialog';

const GROUPS: Array<{ key: WhatsAppTemplateItem['group']; label: string; description: string }> = [
  { key: 'event', label: 'Automatic messages', description: 'Sent when something happens, like a payment' },
  { key: 'automation', label: 'Reminders', description: 'Sent on a schedule, like an expiry reminder' },
  { key: 'campaign', label: 'Messages you send', description: 'Used when you send a message to many members' },
];

/** WhatsApp wording: what is sent today and the approval state. Only mounted for `notifications:manage`. */
export function WhatsAppTemplatesTab() {
  const templates = useWhatsAppTemplates();
  const [editingKey, setEditingKey] = React.useState<string | null>(null);

  if (templates.isPending) {
    return (
      <div role="status" aria-label="Loading WhatsApp templates" className="grid gap-3.5 md:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <SkeletonBlock key={i} height={190} />
        ))}
      </div>
    );
  }
  if (!templates.data) {
    return (
      <EmptyState
        icon={AlertTriangle}
        accent="staff"
        title="Could not load your WhatsApp templates"
        action={
          <Button type="button" size="sm" variant="outline" disabled={templates.isFetching} onClick={() => void templates.refetch()}>
            Try again
          </Button>
        }
      />
    );
  }

  const { hasLogo, hasPhone, items } = templates.data;
  const missing = [hasLogo ? null : 'logo', hasPhone ? null : 'phone number'].filter(Boolean).join(' and ');
  return (
    <div className="space-y-5">
      <WhatsAppChannelSwitch channel={templates.data} />
      {missing ? (
        <Banner tone="info" title={`Your gym has no ${missing} yet`}>
          Every message shows your gym&apos;s logo, name and phone number. Add your {missing} in Gym Settings so members can see it.
        </Banner>
      ) : null}
      <p className="text-sm text-muted-foreground">WhatsApp needs every new text to be approved first. Until it is approved, members keep getting your current message.</p>
      {!items.length ? <EmptyState icon={MessageCircle} title="No WhatsApp templates to show yet" /> : null}
      {GROUPS.map((g) => {
        const list = items.filter((i) => i.group === g.key);
        if (!list.length) return null;
        return (
          <ChartCard key={g.key} title={g.label} subtitle={g.description}>
            <div className="grid gap-3.5 md:grid-cols-2 xl:grid-cols-3">
              {list.map((item) => (
                <WhatsAppTemplateCard key={item.eventKey} item={item} onEdit={() => setEditingKey(item.eventKey)} />
              ))}
            </div>
          </ChartCard>
        );
      })}
      <WhatsAppTemplateDialog item={items.find((i) => i.eventKey === editingKey) ?? null} onClose={() => setEditingKey(null)} />
    </div>
  );
}
