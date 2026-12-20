import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ isStaff: false, open: true, calls: [] as string[] }));

vi.mock('../utils/auth-module.factory', () => ({
  buildAuthModule: () => ({
    canUsePhoneLogin: async () => h.isStaff,
    requestPhoneLoginOtp: async () => void h.calls.push('staff:request'),
    resendPhoneLoginOtp: async () => void h.calls.push('staff:resend'),
    verifyPhoneLoginOtp: async () => {
      h.calls.push('staff:verify');
      return { accessToken: 'staff-token' };
    },
  }),
}));
vi.mock('../../member-auth/services/member-auth.service', () => ({
  MemberAuthService: class {
    async requestPhoneLoginOtp() {
      h.calls.push('member:request');
    }
    async resendPhoneLoginOtp() {
      h.calls.push('member:resend');
    }
    async verifyPhoneLoginOtp() {
      h.calls.push('member:verify');
      return { accessToken: 'member-token' };
    }
  },
}));
vi.mock('../../tenants/service/tenant.service', () => ({
  tenantService: {
    resolveBySlug: async () => ({ record: {} }),
    assertTenantAccessible: () => {
      if (!h.open) throw new Error('expired');
    },
  },
}));

import { GymPhoneLoginService } from './gym-phone-login.service';

describe('GymPhoneLoginService — one mobile login for staff and members', () => {
  const service = new GymPhoneLoginService({ id: 't1', slug: 'gym' });

  beforeEach(() => {
    h.isStaff = false;
    h.open = true;
    h.calls = [];
  });

  it('a staff number uses only the staff flow, so someone who is also a member gets ONE code', async () => {
    h.isStaff = true;
    await service.requestOtp('9876500000');
    await service.resendOtp('9876500000');
    expect(await service.verifyOtp('9876500000', '123456', {})).toEqual({ accessToken: 'staff-token', actorType: 'staff' });
    expect(h.calls).toEqual(['staff:request', 'staff:resend', 'staff:verify']);
  });

  it('any other number uses only the member flow', async () => {
    await service.requestOtp('9876500000');
    await service.resendOtp('9876500000');
    expect(await service.verifyOtp('9876500000', '123456', {})).toEqual({ accessToken: 'member-token', actorType: 'member' });
    expect(h.calls).toEqual(['member:request', 'member:resend', 'member:verify']);
  });

  it('an expired gym sends members no code (silently) but still lets staff in to pay', async () => {
    h.open = false;
    await expect(service.requestOtp('9876500000')).resolves.toBeUndefined();
    await expect(service.resendOtp('9876500000')).resolves.toBeUndefined();
    expect(h.calls).toEqual([]);
    h.isStaff = true;
    await service.requestOtp('9876500000');
    expect(h.calls).toEqual(['staff:request']);
  });
});
