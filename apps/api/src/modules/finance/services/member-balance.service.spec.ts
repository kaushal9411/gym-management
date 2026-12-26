import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  membership: null as Record<string, unknown> | null,
  transferredIn: null as Record<string, unknown> | null,
  payments: [] as Array<{ finalAmount: number; refunds: Array<{ amount: number }> }>,
  lastPaymentWhere: undefined as Record<string, unknown> | undefined,
  openInvoice: null as { id: string; totalAmount: number } | null,
  calls: [] as Array<[string, ...unknown[]]>,
}));

vi.mock('../../../infrastructure/database/tenant-scoped-client', () => ({
  getTenantScopedClient: () => ({
    membership: { findFirst: vi.fn(async () => state.membership) },
    membershipTransfer: { findFirst: vi.fn(async () => state.transferredIn) },
    memberInvoice: { findFirst: vi.fn(async () => state.openInvoice) },
    memberPayment: {
      findMany: vi.fn(async (args: { where: Record<string, unknown> }) => {
        state.lastPaymentWhere = args.where;
        return state.payments;
      }),
    },
  }),
}));
vi.mock('../repositories/member-invoice.repository', () => ({
  MemberInvoiceRepository: class {
    async setStatus(id: string, status: string) {
      state.calls.push(['setStatus', id, status]);
    }
    async resizeBalance(_tenantId: string, id: string, amount: number) {
      state.calls.push(['resize', id, amount]);
    }
  },
}));
vi.mock('./member-invoice.service', () => ({
  MemberInvoiceService: class {
    async createBalanceInvoice(input: { amount: number }) {
      state.calls.push(['create', input.amount]);
    }
  },
}));

import { MemberBalanceService, membershipExpectedTotal, membershipFeesAtAssignment } from './member-balance.service';

const membership = (overrides: Record<string, unknown> = {}) => ({
  id: 'ms-1',
  status: 'ACTIVE',
  memberId: 'm-1',
  priceAtAssignment: 2000,
  feesAtAssignment: 0,
  discountAtAssignment: 0,
  plan: { name: 'Monthly', discountPercentage: 0, taxPercentage: 0 },
  member: { branchId: 'b-1' },
  ...overrides,
});

describe('MemberBalanceService#collectable — the "no double payment on one membership" guard', () => {
  const service = new MemberBalanceService('tenant-1');

  beforeEach(() => {
    state.membership = membership();
    state.transferredIn = null;
    state.payments = [];
    state.lastPaymentWhere = undefined;
  });

  it('the whole price is collectable on an unpaid membership', async () => {
    expect(await service.collectable('ms-1')).toEqual({ blocked: null, remaining: 2000 });
  });

  it('only the unpaid remainder is collectable after a part payment', async () => {
    state.payments = [{ finalAmount: 1500, refunds: [] }];
    expect((await service.collectable('ms-1')).remaining).toBe(500);
  });

  it('nothing is collectable once the membership is fully paid', async () => {
    state.payments = [{ finalAmount: 2000, refunds: [] }];
    expect((await service.collectable('ms-1')).remaining).toBe(0);
  });

  it('refunds are netted off, so a refunded mistake can be re-recorded', async () => {
    state.payments = [{ finalAmount: 2000, refunds: [{ amount: 2000 }] }];
    expect((await service.collectable('ms-1')).remaining).toBe(2000);
    state.payments = [{ finalAmount: 2000, refunds: [{ amount: 300 }] }];
    expect((await service.collectable('ms-1')).remaining).toBe(300);
  });

  it('uses the discount-then-tax price the balance invoice is built from', async () => {
    state.membership = membership({ plan: { name: 'Monthly', discountPercentage: 10, taxPercentage: 18 } });
    // (2000 - 10%) * 1.18 = 2124
    expect((await service.collectable('ms-1')).remaining).toBe(2124);
  });

  it('excludes the payment being edited from what counts as already paid', async () => {
    await service.collectable('ms-1', 'pay-9');
    expect(state.lastPaymentWhere).toMatchObject({ id: { not: 'pay-9' } });
  });

  it('counts PENDING (an unpaid payment link) so a link and a cash payment cannot both cover the same balance', async () => {
    await service.collectable('ms-1');
    expect((state.lastPaymentWhere?.status as { in: string[] }).in).toContain('PENDING');
  });

  it.each(['CANCELLED', 'SUPERSEDED'])('blocks a %s membership outright', async (status) => {
    state.membership = membership({ status });
    const result = await service.collectable('ms-1');
    expect(result.blocked).toMatch(/no longer active/);
    expect(result.remaining).toBe(0);
  });

  it('blocks a membership received by transfer — the sender already paid for it', async () => {
    state.transferredIn = { id: 'transfer-1' };
    const result = await service.collectable('ms-1');
    expect(result.blocked).toMatch(/transferred from another member/);
  });

  it('an EXPIRED membership can still be paid — the member owes it', async () => {
    state.membership = membership({ status: 'EXPIRED' });
    expect((await service.collectable('ms-1')).blocked).toBeNull();
  });
});

describe('membershipExpectedTotal — what a membership bills', () => {
  const plan = { discountPercentage: 12.5, taxPercentage: 18 };

  it('is the discount-then-tax plan price when there are no fees or discount', () => {
    // (1999.99 - 12.5%) * 1.18 = 2064.99
    expect(membershipExpectedTotal({ priceAtAssignment: 1999.99, plan })).toBe(2064.99);
  });

  it('adds the one-off fees (joining + registration) and takes off the staff discount', () => {
    expect(membershipExpectedTotal({ priceAtAssignment: 1999.99, feesAtAssignment: 500, discountAtAssignment: 100, plan })).toBe(2464.99);
  });

  it('never goes below 0', () => {
    expect(membershipExpectedTotal({ priceAtAssignment: 100, discountAtAssignment: 500, plan: { discountPercentage: 0, taxPercentage: 0 } })).toBe(0);
  });
});

describe('membershipFeesAtAssignment — one-off fees on a new assignment', () => {
  it('bills the joining fee and the registration fee on the first membership', () => {
    expect(membershipFeesAtAssignment({ joiningFee: '500.00' }, { registrationFee: '250.50', previousMemberships: 0 })).toBe(750.5);
  });

  it('bills only the joining fee when the member had a membership before', () => {
    expect(membershipFeesAtAssignment({ joiningFee: '500.00' }, { registrationFee: '250.50', previousMemberships: 2 })).toBe(500);
  });

  it('is 0 when the plan has no joining fee and no registration fee was set', () => {
    expect(membershipFeesAtAssignment({ joiningFee: '0.00' }, { registrationFee: null, previousMemberships: 0 })).toBe(0);
  });
});

describe('MemberBalanceService — joining fee and staff discount are part of the dues', () => {
  const service = new MemberBalanceService('tenant-1');

  beforeEach(() => {
    state.membership = membership({ feesAtAssignment: 500, discountAtAssignment: 100 });
    state.transferredIn = null;
    state.payments = [];
    state.openInvoice = null;
    state.calls = [];
  });

  it('a full payment of plan + fees − discount is accepted (nothing left over to refuse it)', async () => {
    expect((await service.collectable('ms-1')).remaining).toBe(2400);
  });

  it('the balance invoice bills plan + fees − discount', async () => {
    await service.reconcile('ms-1');
    expect(state.calls).toEqual([['create', 2400]]);
  });

  it('after a partial payment of exactly the cash received, the dues are the rest', async () => {
    state.payments = [{ finalAmount: 1500, refunds: [] }];
    await service.reconcile('ms-1');
    expect(state.calls).toEqual([['create', 900]]);
  });
});

describe('MemberBalanceService#reconcile — part-refunded payments still count', () => {
  const service = new MemberBalanceService('tenant-1');

  beforeEach(() => {
    state.membership = membership();
    state.transferredIn = null;
    state.payments = [];
    state.openInvoice = { id: 'inv-1', totalAmount: 2000 };
    state.calls = [];
  });

  it('counts a part-refunded payment at amount minus refunds (not as 0)', async () => {
    state.payments = [
      { finalAmount: 1400, refunds: [{ amount: 400 }] },
      { finalAmount: 100, refunds: [] },
    ];
    await service.reconcile('ms-1');
    expect(state.calls).toEqual([['resize', 'inv-1', 900]]);
    expect((state.lastPaymentWhere?.status as { in: string[] }).in).toEqual(['SUCCESS', 'PARTIALLY_REFUNDED', 'REFUNDED']);
  });

  it('agrees with the collectable guard when there is no pending link', async () => {
    state.payments = [{ finalAmount: 1400, refunds: [{ amount: 400 }] }];
    await service.reconcile('ms-1');
    const { remaining } = await service.collectable('ms-1');
    expect(state.calls).toEqual([['resize', 'inv-1', remaining]]);
  });

  it('a fully refunded payment pays nothing, so the whole price is due again', async () => {
    state.payments = [{ finalAmount: 2000, refunds: [{ amount: 2000 }] }];
    await service.reconcile('ms-1');
    expect(state.calls).toEqual([]);
  });

  it('settles the open invoice once the kept money covers the price', async () => {
    state.payments = [{ finalAmount: 2500, refunds: [{ amount: 500 }] }];
    await service.reconcile('ms-1');
    expect(state.calls).toEqual([['setStatus', 'inv-1', 'PAID']]);
  });

  it('never bills a deleted (or erased) member again — the open balance is cancelled, not re-created', async () => {
    state.membership = membership({ member: { branchId: 'b-1', deletedAt: new Date('2026-12-21T00:00:00Z') } });
    await service.reconcile('ms-1');
    expect(state.calls).toEqual([['setStatus', 'inv-1', 'CANCELLED']]);
    state.openInvoice = null;
    state.calls = [];
    await service.reconcile('ms-1');
    expect(state.calls).toEqual([]);
  });
});
