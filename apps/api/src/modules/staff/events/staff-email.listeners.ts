import { env } from '../../../config/env';
import { eventBus } from '../../../core/events/event-bus';
import { logger } from '../../../core/logging/logger';
import { prisma } from '../../../infrastructure/database/prisma';
import { loadEmailBranding } from '../../../infrastructure/mail/branding';
import { buildInvitationEmail } from '../../authentication/events/auth-email.listeners';
import { sendWhatsAppEvent } from '../../communications/services/whatsapp-event.service';
import { sendGatedEmail } from '../../tenant-notifications/services/channel-gate.service';
import { notificationTemplateService } from '../../tenant-notifications/services/notification-template.service';
import { tenantService } from '../../tenants/service/tenant.service';
import { StaffEvents } from '../services/staff.service';

/**
 * Staff "activation" reuses the exact invitation email template (Prompt 11)
 * — same "you're invited, set your password" copy — but the accept link
 * points at `/staff-activation/{token}`, a token minted from the
 * PasswordReset table against an ALREADY-CREATED user row (unlike the
 * generic Users/Invitations flow, which creates the user only on accept).
 * This lets Create Staff collect the full profile up front while still
 * requiring the staff member to set their own password before logging in.
 */
export function registerStaffEmailListeners(): void {
  eventBus.onEvent<{ tenantId: string; userId: string; email: string; invitedByName: string; roleLabel: string; token: string }>(
    StaffEvents.ActivationRequested,
    async (payload) => {
      const tenant = await tenantService.resolveById(payload.tenantId);
      if (!tenant) {
        logger.warn('Staff activation email requested for unknown tenant', { tenantId: payload.tenantId });
        return;
      }
      const branding = await loadEmailBranding(payload.tenantId);
      const acceptUrl = `http://${tenant.slug}.${env.platformDomain}/staff-activation/${payload.token}`;
      const copy = await notificationTemplateService.emailCopy(payload.tenantId, 'STAFF_INVITE', { inviterName: payload.invitedByName, roleName: payload.roleLabel, gymName: branding.tenantName });
      const template = buildInvitationEmail(branding, payload.invitedByName, payload.roleLabel, acceptUrl, copy);
      await sendGatedEmail(payload.tenantId, { to: payload.email, subject: template.subject, html: template.html });
      const user = await prisma.user.findFirst({ where: { tenantId: payload.tenantId, id: payload.userId }, select: { name: true, phone: true } });
      await sendWhatsAppEvent({
        tenantId: payload.tenantId,
        phone: user?.phone,
        eventKey: 'STAFF_INVITE',
        vars: { staffName: user?.name ?? '', roleName: payload.roleLabel, link: acceptUrl },
        logText: 'Staff invite (activation link not shown)',
      });
    },
  );
}
