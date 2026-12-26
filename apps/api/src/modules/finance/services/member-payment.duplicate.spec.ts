import { beforeEach, describe, expect, it, vi } from 'vitest';

/** A payment with no plan and no invoice has no "still due" limit — a double press must not record it twice. */
const h = vi.hoisted(() => ({
  rows: [] as Array<Record<string, unknown>>,
  invoices: [] as Array<Record<string, unknown>>,
  due: 1000,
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
    member: { findFirst: async () => ({ id: 'm1', branchId: 'b1', firstName: 'Asha', lastName: 'K', email: null, phone: null }) },
    membership: { findFirst: async () => ({ id: 'ms1' }) },
    memberInvoice: {
      findMany: async () => h.invoices.filter((i) => i.status === 'UNPAID'),
      findFirst: async ({ where }: { where: { id?: string } }) => h.invoices.find((i) => !where.id || i.id === where.id) ?? null,
    },
    tenantSettings: { findUnique: async () => ({ currency: 'INR', currencySymbol: '₹' }) },
    memberPayment: {
      findFirst: async () => null,
      findMany: async ({ where }: { where: { memberId: string; method: string; createdAt: { gte: Date } } }) =>
        h.rows.filter((r) => r.memberId === where.memberId && r.method === where.method && ['SUCCESS', 'PENDING'].includes(r.status as string) && (r.createdAt as Date) >= where.createdAt.gte),
    },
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
const pay = (amount: number, extra: Record<string, unknown> = {}) =>
  new MemberPaymentService('t1').create({ memberId: 'm1', amount, method: 'CASH', status: 'PENDING', ...extra } as never, actor);

describe('member payments — double press without a plan or invoice', () => {
  beforeEach(() => {
    h.rows.length = 0;
    h.invoices = [];
  });

  it('two identical payments pressed at once record only one', async () => {
    const results = await Promise.allSettled([pay(250), pay(250)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect((results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason.message).toContain('saved a few seconds ago');
    expect(h.rows).toHaveLength(1);
  });

  it('still blocked after the first payment got its own receipt invoice', async () => {
    await pay(250);
    h.rows[0]!.invoiceId = 'inv-receipt';
    await expect(pay(250)).rejects.toThrow('saved a few seconds ago');
    expect(h.rows).toHaveLength(1);
  });

  it('a different amount or method is a different payment', async () => {
    await pay(250);
    await pay(300);
    await pay(250, { method: 'UPI' });
    expect(h.rows).toHaveLength(3);
  });

  it('the same payment again after the window is allowed', async () => {
    await pay(250);
    h.rows[0]!.createdAt = new Date(Date.now() - 31_000);
    await pay(250);
    expect(h.rows).toHaveLength(2);
  });

  it('a cancelled first payment does not block a new one', async () => {
    await pay(250);
    h.rows[0]!.status = 'CANCELLED';
    await pay(250);
    expect(h.rows).toHaveLength(2);
  });

  it('payments tied to a plan are left to the still-due rule, not this check', async () => {
    h.due = 1000;
    await pay(250, { membershipId: 'ms1' });
    await pay(250, { membershipId: 'ms1' });
    expect(h.rows).toHaveLength(2);
  });
});
