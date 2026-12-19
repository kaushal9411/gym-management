import { env } from '../../../config/env';
import { AuthEvents, eventBus } from '../../../core/events/event-bus';
import { loadEmailBranding } from '../../../infrastructure/mail/branding';
import {
  invitationEmail as buildInvitationEmail,
  otpCodeEmail,
  passwordChangedEmail,
  passwordResetEmail,
  verifyEmailEmail,
  welcomeEmail,
} from '../../../infrastructure/mail/templates/auth-templates';
import type { EmailBranding } from '../../../infrastructure/mail/templates/base-layout';
import { enqueueEmail } from '../../../infrastructure/queue/email.queue';
import { enqueueSms } from '../../../infrastructure/queue/sms.queue';
import { toE164 } from '../../../infrastructure/sms/phone.util';
import { sendWhatsAppOtp } from '../../communications/services/whatsapp-event.service';
import { sendGatedEmail } from '../../tenant-notifications/services/channel-gate.service';
import { notificationTemplateService } from '../../tenant-notifications/services/notification-template.service';
import { tenantService } from '../../tenants/service/tenant.service';

/** Public tenant-web URL a given tenant's links should point at. */
function portalUrl(tenantSlug: string, path: string): string {
  return `http://${tenantSlug}.${env.platformDomain}${path}`;
}

/** Real per-tenant branding for emails (cached tenant + the gym's contact details). */
async function brandingFor(tenantId: string): Promise<{ branding: EmailBranding; slug: string }> {
  const branding = await loadEmailBranding(tenantId);
  const tenant = await tenantService.resolveById(tenantId);
  return { branding, slug: tenant?.slug ?? '' };
}

/**
 * Wires AuthService's domain events to actual email sends, entirely
 * decoupled from the service that raised them (see core/events/event-bus.ts
 * for why this is an in-process bus rather than the full transactional
 * outbox described in the architecture doc).
 */
export function registerAuthEmailListeners(): void {
  eventBus.onEvent<{
    tenantId: string;
    tenantSlug: string;
    userId: string;
    name: string;
    email: string;
    verificationToken: string;
    isResend?: boolean;
  }>(AuthEvents.UserRegistered, async (payload) => {
    // tenantSlug is already known at registration time (fresher than any cache read).
    const { branding } = await brandingFor(payload.tenantId);
    const verifyUrl = portalUrl(payload.tenantSlug, `/verify-email?token=${payload.verificationToken}`);
    const template = payload.isResend
      ? verifyEmailEmail(branding, payload.name, verifyUrl)
      : welcomeEmail(branding, payload.name, verifyUrl);
    await sendGatedEmail(payload.tenantId, { to: payload.email, subject: template.subject, html: template.html });
  });

  eventBus.onEvent<{ tenantId: string; userId: string; name: string; email: string; resetToken: string }>(
    AuthEvents.PasswordResetRequested,
    async (payload) => {
      const { branding, slug } = await brandingFor(payload.tenantId);
      const resetUrl = portalUrl(slug, `/reset-password?token=${payload.resetToken}`);
      const template = passwordResetEmail(branding, payload.name, resetUrl, undefined, await notificationTemplateService.platformEmailCopy('PASSWORD_RESET', { name: payload.name, gymName: branding.tenantName }));
      await enqueueEmail({ to: payload.email, subject: template.subject, html: template.html });
    },
  );

  eventBus.onEvent<{ tenantId: string; userId: string; name: string; email: string }>(
    AuthEvents.PasswordChanged,
    async (payload) => {
      const { branding } = await brandingFor(payload.tenantId);
      const template = passwordChangedEmail(branding, payload.name);
      await enqueueEmail({ to: payload.email, subject: template.subject, html: template.html });
    },
  );

  eventBus.onEvent<{
    tenantId: string;
    userId: string;
    name: string;
    email: string;
    phone?: string | null;
    code: string;
    expiresInMinutes: number;
  }>('auth.otp_issued', async (payload) => {
    const { branding } = await brandingFor(payload.tenantId);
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
  });
}

/** Exported for the (future) staff-invitation module to reuse without duplicating template wiring. */
export { buildInvitationEmail };
