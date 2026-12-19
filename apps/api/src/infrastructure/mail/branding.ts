import { logger } from '../../core/logging/logger';
import { getPlatformBranding, getPlatformName } from '../../modules/admin-settings/services/platform-config.service';
import { tenantService } from '../../modules/tenants/service/tenant.service';
import { prisma } from '../database/prisma';


import type { EmailBranding } from './templates/base-layout';

/**
 * Real per-tenant email branding: name, brand colour, logo (from the cached tenant record) plus the gym's own
 * contact email/phone/address from TenantProfile when filled in (the main branch's numbers stand in for a missing
 * gym phone, so members always get a number to call if the gym entered one anywhere). Falls back to the platform's own
 * branding for an unknown tenant; a failed profile lookup only drops the contact lines. `platformName` is set even for a
 * real tenant — some copy ("is ready on <platform>!", "Powered by <platform>") refers to the SaaS, not the gym.
 */
export async function loadEmailBranding(tenantId: string): Promise<EmailBranding> {
  const tenant = await tenantService.resolveById(tenantId);
  if (!tenant) return getPlatformBranding();
  let supportEmail: string | undefined;
  let supportPhone: string | undefined;
  let address: string | undefined;
  try {
    const [profile, branch] = await Promise.all([
      prisma.tenantProfile.findUnique({ where: { tenantId }, select: { email: true, phone: true, alternatePhone: true, addressLine: true, city: true, state: true, postalCode: true } }),
      prisma.branch.findFirst({ where: { tenantId, isDefault: true }, select: { email: true, phone: true, whatsappNumber: true } }),
    ]);
    supportEmail = profile?.email || branch?.email || undefined;
    supportPhone = profile?.phone || profile?.alternatePhone || branch?.phone || branch?.whatsappNumber || undefined;
    address = [profile?.addressLine, profile?.city, profile?.state, profile?.postalCode].filter(Boolean).join(', ') || undefined;
  } catch (error) {
    logger.warn('Could not load tenant contact details for email', { tenantId, error: error instanceof Error ? error.message : String(error) });
  }
  return {
    tenantName: tenant.name,
    platformName: await getPlatformName(),
    primaryColor: tenant.branding.primaryColor,
    logoUrl: tenant.branding.emailLogoUrl ?? tenant.branding.logoUrl,
    supportEmail,
    supportPhone,
    address,
  };
}
