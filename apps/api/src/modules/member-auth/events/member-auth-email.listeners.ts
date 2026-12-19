import { env } from '../../../config/env';
import { eventBus } from '../../../core/events/event-bus';
import { logger } from '../../../core/logging/logger';
import { prisma } from '../../../infrastructure/database/prisma';
import { loadEmailBranding } from '../../../infrastructure/mail/branding';
import { memberPortalInviteEmail, otpCodeEmail, passwordResetEmail } from '../../../infrastructure/mail/templates/auth-templates';
import { enqueueEmail } from '../../../infrastructure/queue/email.queue';
import { enqueueSms } from '../../../infrastructure/queue/sms.queue';
import { toE164 } from '../../../infrastructure/sms/phone.util';
import { sendWhatsAppEvent, sendWhatsAppOtp } from '../../communications/services/whatsapp-event.service';
import { decryptMemberField } from '../../members/utils/member-pii.util';
import { sendGatedEmail } from '../../tenant-notifications/services/channel-gate.service';
import { notificationTemplateService } from '../../tenant-notifications/services/notification-template.service';
import { tenantService } from '../../tenants/service/tenant.service';
import { MemberAuthEvents } from '../services/member-auth.service';

/** Member-portal links point at `/portal/*`, not `/staff-activation`/`/reset-password` — those are the staff plane's paths. */
function portalUrl(tenantSlug: string, path: string): string {
  return `http://${tenantSlug}.${env.platformDomain}${path}`;
}

export function registerMemberAuthEmailListeners(): void {
  eventBus.onEvent<{ tenantId: string; memberId: string; email: string; name: string; token: string }>(MemberAuthEvents.ActivationRequested, async (payload) => {
    const tenant = await tenantService.resolveById(payload.tenantId);
    if (!tenant) {
      logger.warn('Member portal activation email requested for unknown tenant', { tenantId: payload.tenantId });
      return;
    }
    const branding = await loadEmailBranding(payload.tenantId);
    const acceptUrl = portalUrl(tenant.slug, `/portal/activate/${payload.token}`);
    const copy = await notificationTemplateService.emailCopy(payload.tenantId, 'PORTAL_INVITE', { memberName: payload.name, gymName: branding.tenantName });
    const template = memberPortalInviteEmail(branding, payload.name, acceptUrl, copy);
    await sendGatedEmail(payload.tenantId, { to: payload.email, subject: template.subject, html: template.html });
    const member = await prisma.member.findFirst({ where: { tenantId: payload.tenantId, id: payload.memberId }, select: { phone: true } });
    await sendWhatsAppEvent({
      tenantId: payload.tenantId,
      phone: member?.phone ? decryptMemberField(member.phone) : null,
      eventKey: 'PORTAL_INVITE',
      vars: { memberName: payload.name, link: acceptUrl },
      logText: 'Member portal invite (activation link not shown)',
    });
  });

  eventBus.onEvent<{ tenantId: string; email: string; name: string; token: string }>(MemberAuthEvents.PasswordResetRequested, async (payload) => {
    const tenant = await tenantService.resolveById(payload.tenantId);
    if (!tenant) {
      logger.warn('Member portal password reset email requested for unknown tenant', { tenantId: payload.tenantId });
      return;
    }
    const branding = await loadEmailBranding(payload.tenantId);
    const resetUrl = portalUrl(tenant.slug, `/portal/reset-password?token=${payload.token}`);
    const template = passwordResetEmail(branding, payload.name, resetUrl, undefined, await notificationTemplateService.platformEmailCopy('PASSWORD_RESET', { name: payload.name, gymName: branding.tenantName }));
    await enqueueEmail({ to: payload.email, subject: template.subject, html: template.html });
  });

  eventBus.onEvent<{ tenantId: string; memberId: string; name: string; email: string; phone?: string | null; code: string; expiresInMinutes: number }>(
    MemberAuthEvents.OtpIssued,
    async (payload) => {
      const branding = await loadEmailBranding(payload.tenantId);
      const template = otpCodeEmail(branding, payload.name, payload.code, payload.expiresInMinutes, await notificationTemplateService.platformEmailCopy('LOGIN_OTP', { name: payload.name, gymName: branding.tenantName, code: payload.code, minutes: String(payload.expiresInMinutes) }));
      await enqueueEmail({ to: payload.email, subject: template.subject, html: template.html });
      await sendWhatsAppOtp({ tenantId: payload.tenantId, phone: payload.phone, code: payload.code });
      // Never gated by the tenant's SMS quota/toggle (same reasoning as the email leg above) — an OTP must always attempt to go out.
      if (payload.phone) {
        await enqueueSms({
          tenantId: payload.tenantId,
          to: toE164(payload.phone),
          body: `${branding.tenantName}: your verification code is ${payload.code}. Valid for ${payload.expiresInMinutes} minutes.`,
          skipDeliveryLog: true,
        });
      }
    },
  );
}
