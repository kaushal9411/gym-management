import { logger } from '../../../core/logging/logger';
import { prisma } from '../../../infrastructure/database/prisma';
import { enqueueWhatsApp } from '../../../infrastructure/queue/whatsapp.queue';
import { toE164 } from '../../../infrastructure/sms/phone.util';
import { LOGIN_OTP_WHATSAPP_EVENT } from '../../admin-notification-settings/constants/whatsapp-events';
import { recordNotificationDelivery } from '../../tenant-notifications/repositories/notification-delivery-log.repository';
import { checkAndConsumeChannelQuota, isChannelSwitchedOn } from '../../tenant-notifications/services/channel-gate.service';

import { NO_WHATSAPP_TEMPLATE_MESSAGE, prepareWhatsAppTemplate } from './channel-sender.service';

export interface WhatsAppEventSend {
  tenantId: string;
  phone: string | null | undefined;
  eventKey: string;
  vars: Record<string, string>;
  /** What the Message Log shows. Must NOT contain activation links or codes — anyone who can read the log could use them. */
  logText: string;
}

/**
 * The WhatsApp copy of an email that is sent directly rather than through `fireTemplated` / the automation engine
 * (invoice, portal invite, staff invite). Same rules as every other WhatsApp send: gym switched on -> approved template
 * mapped -> monthly quota. A gym without WhatsApp gets nothing and no log noise. Never throws: the email has already
 * been handled by the caller and must not be affected by WhatsApp.
 */
export async function sendWhatsAppEvent(send: WhatsAppEventSend): Promise<void> {
  const { tenantId, phone, eventKey, vars, logText } = send;
  if (!phone) return;
  try {
    if (!(await isChannelSwitchedOn(tenantId, 'WHATSAPP'))) return;
    const to = toE164(phone);
    const gymName = vars.gymName ?? (await prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }))?.name ?? '';
    const template = await prepareWhatsAppTemplate(tenantId, { eventKey, vars: { ...vars, gymName, title: logText, message: logText } });
    if (!template) {
      await recordNotificationDelivery({ tenantId, channel: 'WHATSAPP', recipient: to, content: logText, status: 'SKIPPED_DISABLED', errorMessage: NO_WHATSAPP_TEMPLATE_MESSAGE });
      return;
    }
    const gate = await checkAndConsumeChannelQuota(tenantId, 'WHATSAPP');
    if (!gate.allowed) {
      await recordNotificationDelivery({ tenantId, channel: 'WHATSAPP', recipient: to, content: logText, status: gate.reason === 'quota_exceeded' ? 'SKIPPED_QUOTA' : 'SKIPPED_DISABLED', errorMessage: gate.reason });
      return;
    }
    await enqueueWhatsApp({ tenantId, to, body: logText, template });
  } catch (error) {
    logger.error('WhatsApp event send failed', { tenantId, eventKey, error: error instanceof Error ? error.message : String(error) });
  }
}

/**
 * Login / verification code on WhatsApp, next to the email and SMS copies. Like those, it is not subject to the gym's
 * toggle or quota (a login code must always attempt to go out) and is never written to the Message Log. Mapping
 * "Login OTP" in Super Admin is the switch: unmapped = email/SMS only, silently. Never throws.
 */
export async function sendWhatsAppOtp(params: { tenantId: string; phone: string | null | undefined; code: string }): Promise<void> {
  if (!params.phone) return;
  try {
    const template = await prepareWhatsAppTemplate(params.tenantId, { eventKey: LOGIN_OTP_WHATSAPP_EVENT, vars: { code: params.code } });
    if (!template) return;
    await enqueueWhatsApp({
      tenantId: params.tenantId,
      to: toE164(params.phone),
      body: 'Login verification code',
      // Meta's authentication templates repeat the code as the parameter of their "Copy code" button.
      template: { ...template, otpCode: params.code },
      skipDeliveryLog: true,
    });
  } catch (error) {
    logger.error('WhatsApp OTP send failed', { tenantId: params.tenantId, error: error instanceof Error ? error.message : String(error) });
  }
}
