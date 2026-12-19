import { Queue } from 'bullmq';

import type { ResolvedWhatsAppTemplate } from '../../modules/admin-notification-settings/utils/whatsapp-template.util';

import { createQueueConnection } from './connection';

export interface WhatsAppJobData {
  tenantId: string;
  to: string;
  /** Human-readable copy of what was sent — written to the Message Log's `content`; never sent to Meta as free text. */
  body: string;
  /** The approved Meta template + its filled parameters (resolved from the super admin's mapping at enqueue time). */
  template?: ResolvedWhatsAppTemplate;
  /** Set only by the communications campaign sender - see `EmailJobData.campaignRecipientId`. */
  campaignRecipientId?: string;
  /** Login codes only — never written to the Message Log (same as `SmsJobData.skipDeliveryLog`). */
  skipDeliveryLog?: boolean;
}

/** Producer side of async WhatsApp delivery — same shape as `sms.queue.ts`; sent through Meta's WhatsApp Cloud API (`infrastructure/whatsapp/meta-whatsapp.client.ts`). */
export const whatsappQueue = new Queue<WhatsAppJobData, void, 'send'>('notifications-whatsapp', {
  connection: createQueueConnection(),
  defaultJobOptions: {
    attempts: 5,
    backoff: { type: 'exponential', delay: 2000 },
    removeOnComplete: { count: 500 },
    removeOnFail: { count: 1000 },
  },
});

export async function enqueueWhatsApp(data: WhatsAppJobData): Promise<void> {
  await whatsappQueue.add('send', data);
}
