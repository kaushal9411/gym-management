'use client';

import * as React from 'react';
import { AlertTriangle, Bell, CalendarCheck, CreditCard, Dumbbell, HeartHandshake, UserCheck } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { toAuthServiceError } from '@/features/auth/services/api-client';
import { ChartCard, EmptyState, SkeletonBlock } from '@/features/reports/components/ui';
import { accentChipStyle } from '@/features/reports/lib/reports-theme';
import { useNotificationTemplates, useUpdateNotificationTemplate } from '../hooks/use-notifications';
import type { NotificationTemplate } from '../types';
import { TemplateEditDialog } from './template-edit-dialog';
import { TemplateCard, type TemplateGroup } from './template-parts';

const GROUPS: TemplateGroup[] = [
  { key: 'membership', label: 'Membership', description: 'Expiry reminders and renewals', accent: 'members', icon: UserCheck, types: ['MEMBERSHIP_EXPIRY', 'MEMBERSHIP_RENEWAL'] },
  { key: 'payments', label: 'Payments', description: 'Invoices, payment results and reminders', accent: 'finance', icon: CreditCard, types: ['INVOICE_SENT', 'PAYMENT_SUCCESS', 'PAYMENT_FAILED', 'PAYMENT_OVERDUE', 'INVOICE_DUE_SOON'] },
  { key: 'attendance', label: 'Attendance', description: 'Check-ins and class reminders', accent: 'attendance', icon: CalendarCheck, types: ['ATTENDANCE_CONFIRMATION', 'CLASS_REMINDER', 'CLASS_SCHEDULED_OR_CHANGED'] },
  { key: 'plans', label: 'Plans', description: 'Workout and diet assignments', accent: 'operations', icon: Dumbbell, types: ['WORKOUT_ASSIGNMENT', 'DIET_ASSIGNMENT'] },
  { key: 'engagement', label: 'Engagement', description: 'Invites, welcome and goodwill messages', accent: 'staff', icon: HeartHandshake, types: ['PORTAL_INVITE', 'STAFF_INVITE', 'NEW_MEMBER_REGISTRATION', 'WELCOME_MESSAGE', 'BIRTHDAY_WISHES', 'WE_MISS_YOU'] },
];
const GROUPED = new Set(GROUPS.flatMap((g) => g.types));

/** Email, push, SMS and in-app wording. Only mounted for `notifications:manage`. */
export function MessageTemplatesTab() {
  const templates = useNotificationTemplates();
  const updateTemplate = useUpdateNotificationTemplate();
  const [editing, setEditing] = React.useState<NotificationTemplate | null>(null);
  const [togglingType, setTogglingType] = React.useState<string | null>(null);

  if (templates.isPending) {
    return (
      <div role="status" aria-label="Loading messages" className="grid gap-3.5 md:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <SkeletonBlock key={i} height={200} />
        ))}
      </div>
    );
  }
  if (!templates.data) {
    return (
      <EmptyState
        icon={AlertTriangle}
        accent="staff"
        title="Could not load your messages"
        action={
          <Button type="button" size="sm" variant="outline" disabled={templates.isFetching} onClick={() => void templates.refetch()}>
            Try again
          </Button>
        }
      />
    );
  }
  if (!templates.data.length) return <EmptyState icon={Bell} title="No messages to show yet" />;

  const byType = new Map(templates.data.map((t) => [t.type, t]));
  // Templates the API returns that are not in any group (future types) still show up.
  const extra = templates.data.filter((t) => !GROUPED.has(t.type));

  const toggleActive = (t: NotificationTemplate) => {
    setTogglingType(t.type);
    updateTemplate.mutate(
      { type: t.type, input: { channels: t.channels, titleTemplate: t.titleTemplate, bodyTemplate: t.bodyTemplate, isActive: !t.isActive } },
      {
        onSuccess: () => toast.success(t.isActive ? `${t.label} disabled.` : `${t.label} enabled.`),
        onError: (error) => toast.error(toAuthServiceError(error).message),
        onSettled: () => setTogglingType(null),
      },
    );
  };

  const renderCards = (items: NotificationTemplate[], accent: TemplateGroup['accent']) => (
    <div className="grid gap-3.5 md:grid-cols-2 xl:grid-cols-3">
      {items.map((t, i) => (
        <TemplateCard key={t.type} template={t} accent={accent} index={i} toggling={togglingType === t.type} onToggle={() => toggleActive(t)} onEdit={() => setEditing(t)} />
      ))}
    </div>
  );

  return (
    <div className="space-y-5">
      <p className="text-sm text-muted-foreground">Changes here apply immediately. Messages you have not changed use the default text. Your logo, gym name, phone number and email are added to every email automatically.</p>
      {GROUPS.map((g) => {
        const items = g.types.map((t) => byType.get(t)).filter((t): t is NotificationTemplate => Boolean(t));
        if (!items.length) return null;
        return (
          <ChartCard
            key={g.key}
            title={
              <span className="inline-flex items-center gap-2.5">
                <span className="flex size-8 items-center justify-center rounded-lg" style={accentChipStyle(g.accent)}>
                  <g.icon className="size-4" aria-hidden />
                </span>
                {g.label}
              </span>
            }
            subtitle={g.description}
          >
            {renderCards(items, g.accent)}
          </ChartCard>
        );
      })}
      {extra.length ? (
        <ChartCard title={<span className="inline-flex items-center gap-2"><Bell className="size-4" aria-hidden /> Other</span>}>{renderCards(extra, 'analytics')}</ChartCard>
      ) : null}
      <TemplateEditDialog template={editing} onClose={() => setEditing(null)} />
    </div>
  );
}
