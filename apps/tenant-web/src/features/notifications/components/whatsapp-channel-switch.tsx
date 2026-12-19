'use client';

import { toast } from 'sonner';

import { usePermissions } from '@/features/auth/hooks/use-permissions';
import { toAuthServiceError } from '@/features/auth/services/api-client';
import { useUpdateTenantNotificationSettings } from '@/features/gym-settings/hooks/use-gym-settings';
import type { WhatsAppTemplateList } from '../types';
import { Switch } from './template-parts';

/** The gym's WhatsApp on/off switch - the same setting as in Gym Settings, so it needs the same `settings:manage` permission. */
export function WhatsAppChannelSwitch({ channel }: { channel: WhatsAppTemplateList }) {
  const { hasPermission } = usePermissions();
  const update = useUpdateTenantNotificationSettings();
  const { channelEnabled: on, channelOffBy } = channel;
  const canSwitch = channelOffBy !== 'PLATFORM' && hasPermission('settings:manage');

  const toggle = () =>
    update.mutate(
      { whatsappNotificationsEnabled: !on },
      {
        onSuccess: () => toast.success(on ? 'WhatsApp messages are off.' : 'WhatsApp messages are on.'),
        onError: (error) => toast.error(toAuthServiceError(error).message),
      },
    );

  return (
    <section aria-label="WhatsApp messages" className="flex items-center justify-between gap-4 rounded-xl border bg-card px-4 py-3 shadow-xs">
      <div className="min-w-0 space-y-0.5">
        <p className="text-sm font-bold">WhatsApp messages are {on ? 'on' : 'off'}</p>
        <p className="text-[13px] text-muted-foreground">
          {on
            ? 'Members get these messages on WhatsApp.'
            : channelOffBy === 'PLATFORM'
              ? channel.channelReason
              : canSwitch
                ? 'Turn this on to send messages on WhatsApp. You can change the texts below at any time.'
                : 'Ask your gym owner to turn WhatsApp on in Gym Settings.'}
        </p>
      </div>
      {canSwitch ? <Switch checked={on} onChange={toggle} disabled={update.isPending} label="WhatsApp messages" /> : null}
    </section>
  );
}
