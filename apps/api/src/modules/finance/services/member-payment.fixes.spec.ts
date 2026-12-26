import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** `MemberPaymentService` money rules: one payment per member at a time, no extra paisa, no ₹0 payments, India dates, cancel releases the invoice. */
const h = vi.hoisted(() => ({
  rows: [] as Array<Record<string, unknown>>,
  invoices: [] as Array<Record<string, unknown>>,
  due: 1000,
  memberDeletedAt: null as Date | null,
  markStatus: vi.fn(),
  reconcile: vi.fn(),
}));

vi.mock('../../../infrastructure/cache/redis', () => {
  const held = new Set<string>();
  return { redis: { set: async (key: string) => (held.has(key) ? null : (held.add(key), 'OK')), del: async (key: string) => void held.delete(key) } };
});
vi.mock('../../../infrastructure/realtime/socket-server', () => ({ emitToTenant: vi.fn() }));
vi.mock('../../authentication/middlewares/branch-access.middleware', () => ({ assertBranchAccess: vi.fn(), getBranchAccess: vi.fn(async () => ({ allBranches: true })) }));
vi.mock('../../authentication/repositories/audit-log.repository', () => ({ AuditLogRepository: class { record = vi.fn(); } }));
vi.mock('../../members/utils/member-pii.util', () => ({ decryptMemberContactNullable: (m: unknown) => m }));
vi.mock('../../tenant-notifications/services/notification-trigger.service', () => ({ notifyPaymentFailed: vi.fn(), notifyPaymentReceived: vi.fn() }));
vi.mock('./member-invoice.service', () => ({ MemberInvoiceService: class { markStatus = h.markStatus; } }));
vi.mock('./member-balance.service', () => ({
  MemberBalanceService: class {
    // A real async gap before answering, like the database — without the member lock, parallel requests all read the full amount as due.
    collectable = async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      const taken = h.rows.filter((r) => r.status === 'PENDING' || r.status === 'SUCCESS').reduce((sum, r) => sum + Number(r.finalAmount), 0);
      return { blocked: null, remaining: Math.round((h.due - taken) * 100) / 100 };
    };
    reconcile = h.reconcile;
  },
}));
vi.mock('../../../infrastructure/database/tenant-scoped-client', () => ({
  getTenantScopedClient: () => ({
    member: { findFirst: async () => ({ id: 'm1', branchId: 'b1', firstName: 'Asha', lastName: 'K', email: null, phone: null, deletedAt: h.memberDeletedAt }) },
    membership: { findFirst: async () => ({ id: 'ms1' }) },
    memberInvoice: {
      findMany: async () => h.invoices.filter((i) => i.status === 'UNPAID'),
      findFirst: async ({ where }: { where: { id?: string } }) => h.invoices.find((i) => !where.id || i.id === where.id) ?? null,
    },
    tenantSettings: { findUnique: async () => ({ currency: 'INR', currencySymbol: '₹' }) },
    memberPayment: { findFirst: async () => null },
    income: { findFirst: async () => null },
  }),
}));
vi.mock('../repositories/member-payment.repository', () => ({
  MemberPaymentRepository: class {
    nextPaymentNumber = async () => `PAY-000${h.rows.length + 1}`;
    findActiveByInvoice = async (_t: string, invoiceId: string) =>
      h.rows.find((r) => r.invoiceId === invoiceId && ['PENDING', 'SUCCESS', 'PARTIALLY_REFUNDED'].includes(r.status as string)) ?? null;
    findById = async (_t: string, id: string) => h.rows.find((r) => r.id === id) ?? null;
    sumRefunded = async () => 0;
    create = async (data: Record<string, unknown>) => {
      const row = {
        transactionReference: null, invoiceId: null, ...data,
        id: `pay-${h.rows.length + 1}`, createdAt: new Date(), updatedAt: new Date(), refunds: [],
        member: { id: 'm1', memberId: 'M1', firstName: 'Asha', lastName: 'K' }, branch: { id: 'b1', name: 'Main' },
        membership: data.membershipId ? { id: data.membershipId, plan: { name: 'Monthly' }, endDate: new Date() } : null, recordedByUser: null,
      };
      h.rows.push(row);
      return row;
    };
    update = async (id: string, data: object) => void Object.assign(h.rows.find((r) => r.id === id)!, data);
  },
}));

import type { IamActor } from '../../authentication/utils/actor.util';

import { MemberPaymentService } from './member-payment.service';

const actor = { userId: 'u1', role: 'OWNER' } as unknown as IamActor;
const service = () => new MemberPaymentService('t1');
const pay = (amount: number, extra: Record<string, unknown> = {}) =>
  service().create({ memberId: 'm1', membershipId: 'ms1', amount, method: 'CASH', status: 'PENDING', ...extra } as never, actor);

describe('member payments — money rules', () => {
  beforeEach(() => {
    h.rows.length = 0;
    h.invoices = [];
    h.due = 1000;
    h.markStatus.mockReset();
    h.reconcile.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it('three identical payments sent at the same moment record only one', async () => {
    const results = await Promise.allSettled([pay(1000), pay(1000), pay(1000)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected').map((r) => (r as PromiseRejectedResult).reason.message)).toEqual([
      expect.stringContaining('already fully paid'),
      expect.stringContaining('already fully paid'),
    ]);
    expect(h.rows).toHaveLength(1);
  });

  it('refuses even one paisa more than is due', async () => {
    h.due = 1064.99;
    await expect(pay(1065)).rejects.toThrow('more than what is still due on this membership (1064.99)');
    await expect(pay(1064.99)).resolves.toMatchObject({ finalAmount: '1064.99' });
  });

  it('refuses a discount that eats the whole amount instead of recording a ₹0 payment', async () => {
    await expect(pay(500, { discount: 500 })).rejects.toThrow('nothing to collect');
    await expect(pay(500, { discount: 600 })).rejects.toThrow('nothing to collect');
    expect(h.rows).toHaveLength(0);
    await expect(pay(500, { discount: 100, tax: 18 })).resolves.toMatchObject({ finalAmount: '418' });
  });

  it('a payment with no date is dated today in India, not the UTC date', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-26T19:30:00.000Z')); // 01:00 on 27 Dec in India
    const result = await pay(100);
    expect(result.paymentDate).toBe('2026-12-27');
  });

  it('the refund error shows the gym currency, not $', async () => {
    h.rows.push({ id: 'p9', status: 'SUCCESS', finalAmount: 300, branch: { id: 'b1' }, member: { id: 'm1' }, refunds: [] });
    await expect(service().refund('p9', { amount: 400 } as never, actor)).rejects.toThrow('remaining refundable balance (₹300.00)');
  });

  describe('cancelling a payment', () => {
    const paid = (invoice: Record<string, unknown>, paymentCreatedAt: Date) => {
      h.invoices = [{ status: 'PAID', membershipId: null, ...invoice }];
      h.rows.push({
        id: 'p1', status: 'SUCCESS', method: 'CASH', finalAmount: 500, invoiceId: invoice.id, createdAt: paymentCreatedAt,
        branch: { id: 'b1' }, member: { id: 'm1' }, membership: null, refunds: [],
      });
    };

    it('cancels the receipt the payment made for itself', async () => {
      paid({ id: 'inv-r', createdAt: new Date('2026-12-20T10:00:01Z') }, new Date('2026-12-20T10:00:00Z'));
      await service().cancel('p1', actor);
      expect(h.rows[0]!.status).toBe('CANCELLED');
      expect(h.markStatus).toHaveBeenCalledWith('inv-r', 'CANCELLED');
    });

    it('opens again a bill that existed before the payment', async () => {
      paid({ id: 'inv-m', createdAt: new Date('2026-12-01T10:00:00Z') }, new Date('2026-12-20T10:00:00Z'));
      await service().cancel('p1', actor);
      expect(h.markStatus).toHaveBeenCalledWith('inv-m', 'UNPAID');
    });

    it('keeps an older bill cancelled when the member was deleted or erased', async () => {
      paid({ id: 'inv-d', createdAt: new Date('2026-12-01T10:00:00Z') }, new Date('2026-12-20T10:00:00Z'));
      h.memberDeletedAt = new Date('2026-12-21T10:00:00Z');
      try {
        await service().cancel('p1', actor);
        expect(h.markStatus).toHaveBeenCalledWith('inv-d', 'CANCELLED');
      } finally {
        h.memberDeletedAt = null;
      }
    });

    it("cancels a plan's balance invoice it was turned into, and brings the balance due back", async () => {
      paid({ id: 'inv-b', membershipId: 'ms1', createdAt: new Date('2026-12-01T10:00:00Z') }, new Date('2026-12-20T10:00:00Z'));
      h.rows[0]!.membership = { id: 'ms1' };
      await service().cancel('p1', actor);
      expect(h.markStatus).toHaveBeenCalledWith('inv-b', 'CANCELLED');
      expect(h.reconcile).toHaveBeenCalledWith('ms1');
    });
  });
});
