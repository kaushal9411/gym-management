'use client';

import * as React from 'react';
import Link from 'next/link';
import { Lock } from 'lucide-react';

import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { usePermissions } from '@/features/auth/hooks/use-permissions';
import { MessageTemplatesTab } from '@/features/notifications/components/message-templates-tab';
import { NotificationsHero } from '@/features/notifications/components/notifications-hero';
import { WhatsAppTemplatesTab } from '@/features/notifications/components/whatsapp-templates-tab';
import { useNotificationTemplates } from '@/features/notifications/hooks/use-notifications';
import { EmptyState } from '@/features/reports/components/ui';

export default function NotificationSettingsPage() {
  const { hasPermission } = usePermissions();
  const canManage = hasPermission('notifications:manage');
  // Gated: users without notifications:manage never fire a templates request (it would 403); the tabs below only mount when allowed.
  const templates = useNotificationTemplates(canManage);

  if (!canManage) {
    return (
      <div className="mx-auto max-w-lg pt-10">
        <EmptyState
          icon={Lock}
          accent="staff"
          title="Notification settings are managed by admins"
          description="You don't have permission to manage notification templates. Ask your gym owner for the notifications:manage permission."
          action={
            <Link href="/notifications" className="inline-flex h-9 items-center rounded-lg border px-3 text-sm font-bold hover:bg-accent">
              Back to notifications
            </Link>
          }
        />
      </div>
    );
  }

  const list = templates.data ?? [];
  const active = list.filter((t) => t.alwaysOn || t.isActive);

  return (
    <div className="space-y-5">
      <NotificationsHero
        active="settings"
        eyebrow="Communication"
        title="Notification settings"
        subtitle="Change the words of the messages your gym sends. Details like {{memberName}} are filled in automatically."
        backHref="/notifications"
        backLabel="Back to notifications"
        statsLoading={templates.isPending}
        stats={templates.data ? [
          { label: 'Messages active', value: active.length },
          { label: 'With your own text', value: list.filter((t) => t.textSource === 'GYM').length },
          { label: 'Channels in use', value: new Set(active.flatMap((t) => t.channels)).size },
        ] : undefined}
      />

      <Tabs defaultValue="messages">
        <TabsList aria-label="Message type" className="grid h-auto w-full grid-cols-2 sm:inline-grid sm:w-auto">
          <TabsTrigger value="messages" className="min-h-10 whitespace-normal text-[13px] sm:text-sm">Email &amp; app messages</TabsTrigger>
          <TabsTrigger value="whatsapp" className="min-h-10 whitespace-normal text-[13px] sm:text-sm">WhatsApp templates</TabsTrigger>
        </TabsList>
        <TabsContent value="messages">
          <MessageTemplatesTab />
        </TabsContent>
        <TabsContent value="whatsapp">
          <WhatsAppTemplatesTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}
