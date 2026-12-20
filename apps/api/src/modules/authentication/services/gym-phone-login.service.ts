import { MemberAuthService } from '../../member-auth/services/member-auth.service';
import { tenantService } from '../../tenants/service/tenant.service';
import { buildAuthModule } from '../utils/auth-module.factory';

interface GymRef {
  id: string;
  slug: string;
}

interface DeviceInfo {
  ipAddress?: string;
  userAgent?: string;
}

/**
 * One mobile-number login for staff AND members of one gym (the web login page has no Staff/Member choice).
 * A number on an active staff account uses the staff flow, every other number the member flow, so a person who is both
 * gets ONE code and lands in the staff portal (their Member ID still opens the member portal). Each flow's own rules
 * (lockout, 2FA, attempts, cooldown) are unchanged, and nothing here says whether an account exists.
 */
export class GymPhoneLoginService {
  constructor(private readonly gym: GymRef) {}

  async requestOtp(phone: string): Promise<void> {
    const flow = await this.flowFor(phone);
    await flow?.service.requestPhoneLoginOtp(phone);
  }

  async resendOtp(phone: string): Promise<void> {
    const flow = await this.flowFor(phone);
    await flow?.service.resendPhoneLoginOtp(phone);
  }

  async verifyOtp(phone: string, code: string, device: DeviceInfo) {
    const flow = await this.flowFor(phone);
    if (flow?.actorType === 'staff') return { ...(await flow.service.verifyPhoneLoginOtp(phone, code, device)), actorType: 'staff' as const };
    // No flow = a member of an expired gym; the member service answers an unknown code the same generic way.
    const members = flow?.service ?? new MemberAuthService(this.gym.id);
    return { ...(await members.verifyPhoneLoginOtp(phone, code, device)), actorType: 'member' as const };
  }

  private async flowFor(phone: string) {
    const staff = buildAuthModule(this.gym.id);
    if (await staff.canUsePhoneLogin(phone)) return { actorType: 'staff' as const, service: staff };
    // `/auth/*` stays open when a gym's plan has expired so its staff can log in and pay; members must not slip in with them.
    if (!(await this.isOpenToMembers())) return null;
    return { actorType: 'member' as const, service: new MemberAuthService(this.gym.id) };
  }

  private async isOpenToMembers(): Promise<boolean> {
    const resolved = await tenantService.resolveBySlug(this.gym.slug);
    if (!resolved) return false;
    try {
      tenantService.assertTenantAccessible(resolved.record);
      return true;
    } catch {
      return false;
    }
  }
}
