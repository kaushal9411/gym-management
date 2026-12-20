import { beforeEach, describe, expect, it, vi } from 'vitest';

/** `MemberPaymentService` payment-link flow against an in-memory payment table and a fake Razorpay SDK. */
const h = vi.hoisted(() => ({
  rows: [] as Array<Record<string, unknown>>,
  invoices: [] as Array<Record<string, unknown>>,
  remaining: 1000,
  links: new Map<string, { status: string }>(),
  create: vi.fn(),
  cancel: vi.fn(),
  notifyBy: vi.fn(),
}));

vi.mock('../../admin-payment-gateways/services/razorpay-config.service', () => ({
  getRazorpayConfig: async () => ({ keyId: 'k', keySecret: 's', webhookSecret: 'w', source: 'database' }),
}));
vi.mock('razorpay', () => ({
  default: class {
    paymentLink = {
      create: h.create,
      cancel: h.cancel,
      notifyBy: h.notifyBy,
      fetch: async (id: string) => ({ id, short_url: `https://rzp.io/${id}`, status: h.links.get(id)!.status }),
    };
    orders = { fetch: async (id: string) => ({ id, amount: 100, currency: 'INR', status: 'created' }) };
  },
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
vi.mock('./member-invoice.service', () => ({ MemberInvoiceService: class {} }));
vi.mock('./member-balance.service', () => ({
  MemberBalanceService: class {
    collectable = async () => ({
      blocked: null,
      remaining: h.remaining - h.rows.filter((r) => r.status === 'PENDING' || r.status === 'SUCCESS').reduce((sum, r) => sum + Number(r.finalAmount), 0),
    });
  },
}));
vi.mock('../../../infrastructure/database/tenant-scoped-client', () => ({
  getTenantScopedClient: () => ({
    member: { findFirst: async () => ({ id: 'm1', branchId: 'b1', firstName: 'Asha', lastName: 'K', email: 'a@x.com', phone: '98765 43210' }) },
    membership: { findFirst: async () => ({ id: 'ms1' }) },
    memberInvoice: { findMany: async () => h.invoices, findFirst: async () => h.invoices[0] },
    tenantSettings: { findUnique: async () => ({ currency: 'INR' }) },
    memberPayment: { findFirst: async () => h.rows.find((r) => r.status === 'PENDING') ?? null },
  }),
}));
vi.mock('../repositories/member-payment.repository', () => ({
  MemberPaymentRepository: class {
    nextPaymentNumber = async () => `PAY-000${h.rows.length + 1}`;
    findActiveByInvoice = async () => null;
    findPendingOnline = async () => h.rows.filter((r) => r.status === 'PENDING');
    findById = async (_t: string, id: string) => h.rows.find((r) => r.id === id) ?? null;
    create = async (data: Record<string, unknown>) => {
      const row = {
        transactionReference: null, invoiceId: null, ...data,
        id: `pay-${h.rows.length + 1}`, createdAt: new Date(), updatedAt: new Date(), refunds: [],
        member: { id: 'm1', memberId: 'M1', firstName: 'Asha', lastName: 'K' }, branch: { id: 'b1', name: 'Main' }, membership: null, recordedByUser: null,
      };
      h.rows.push(row);
      return row;
    };
    update = async (id: string, data: object) => void Object.assign(h.rows.find((r) => r.id === id)!, data);
    transition = async (_t: string, id: string, from: string[], data: object) => {
      const row = h.rows.find((r) => r.id === id)!;
      if (!from.includes(row.status as string)) return false;
      Object.assign(row, data);
      return true;
    };
  },
}));

import type { IamActor } from '../../authentication/utils/actor.util';

import { MemberPaymentService } from './member-payment.service';

const actor = { userId: 'u1', role: 'OWNER' } as unknown as IamActor;
const send = (amount = 1000) => new MemberPaymentService('t1').createPaymentLink({ memberId: 'm1', amount }, actor);

describe('payment links', () => {
  beforeEach(() => {
    h.rows.length = 0;
    h.links.clear();
    h.remaining = 1000;
    h.invoices = [{ id: 'inv1', membershipId: 'ms1', totalAmount: 1000, status: 'UNPAID' }];
    h.create.mockReset().mockImplementation(async () => {
      const id = `plink_${h.links.size + 1}`;
      h.links.set(id, { status: 'created' });
      return { id, short_url: `https://rzp.io/${id}`, status: 'created' };
    });
    h.cancel.mockReset().mockImplementation(async (id: string) => void (h.links.get(id)!.status = 'cancelled'));
    h.notifyBy.mockReset().mockResolvedValue({});
  });

  it('uses the payment id as the reference (numbers repeat between gyms) and attaches the plan the dues belong to', async () => {
    const result = await send();
    expect(h.create.mock.calls[0]![0]).toMatchObject({ reference_id: 'pay-1', customer: { contact: '9876543210' } });
    expect(h.rows[0]).toMatchObject({ membershipId: 'ms1', status: 'PENDING', transactionReference: 'plink_1' });
    expect(result).toMatchObject({ reused: false, shortUrl: 'https://rzp.io/plink_1' });
  });

  it('sends the open link again instead of refusing or creating a second one', async () => {
    await send();
    const again = await send();
    expect(again).toMatchObject({ reused: true, paymentLinkId: 'plink_1', notifiedEmail: true, notifiedSms: true });
    expect(h.create).toHaveBeenCalledTimes(1);
    expect(h.rows).toHaveLength(1);
  });

  it('two presses at the same moment give one link', async () => {
    const both = await Promise.all([send(), send()]);
    expect(both.map((r) => r.reused).sort()).toEqual([false, true]);
    expect(h.create).toHaveBeenCalledTimes(1);
  });

  it('refuses a link for a plan that is already paid', async () => {
    h.invoices = [];
    h.remaining = 0;
    await expect(send()).rejects.toMatchObject({ httpStatus: 409, message: expect.stringContaining('already fully paid') });
  });

  it('reports a channel that fails on a re-send as not sent', async () => {
    await send();
    h.notifyBy.mockImplementation(async (_id: string, medium: string) => {
      if (medium === 'sms') throw { statusCode: 400, error: { description: 'bad' } };
    });
    expect(await send()).toMatchObject({ reused: true, notifiedEmail: true, notifiedSms: false });
  });

  it('replaces an open link when the amount changed, and leaves part payments that still fit alone', async () => {
    await send(600);
    await send(400);
    expect(h.cancel).not.toHaveBeenCalled();
    h.rows.length = 1;
    await send(1000);
    expect(h.cancel).toHaveBeenCalledWith('plink_1');
    expect(h.rows.map((r) => r.status)).toEqual(['CANCELLED', 'PENDING']);
  });

  it('creates a new link once the old one expired', async () => {
    await send();
    h.links.get('plink_1')!.status = 'expired';
    expect(await send()).toMatchObject({ reused: false, paymentLinkId: 'plink_2' });
    expect(h.rows.map((r) => r.status)).toEqual(['FAILED', 'PENDING']);
  });

  it('a gateway failure gives a clear message and does not block the next try', async () => {
    h.create.mockRejectedValueOnce({ statusCode: 400, error: { description: 'Contact number is invalid' } });
    await expect(send()).rejects.toMatchObject({ httpStatus: 422, message: expect.stringContaining('mobile number') });
    expect(h.rows[0]!.status).toBe('FAILED');
    expect(await send()).toMatchObject({ reused: false });
  });

  it('waits and retries when Razorpay is busy', async () => {
    h.create.mockRejectedValueOnce({ statusCode: 429, error: { description: 'Too many requests' } });
    expect(await send()).toMatchObject({ reused: false });
    expect(h.create).toHaveBeenCalledTimes(2);
  });

  it('asks which invoice when several are unpaid and the amount matches none', async () => {
    h.invoices = [{ id: 'a', membershipId: 'ms1', totalAmount: 300 }, { id: 'b', membershipId: null, totalAmount: 700 }];
    await expect(send(1000)).rejects.toMatchObject({ httpStatus: 409, message: expect.stringContaining('2 unpaid invoices') });
    await send(700);
    expect(h.rows[0]).toMatchObject({ invoiceId: 'b', membershipId: undefined });
  });

  it('cancelling a payment also cancels its link', async () => {
    const { payment } = await send();
    await new MemberPaymentService('t1').cancelOnlinePayment(h.rows.find((r) => r.id === payment.id) as never);
    expect(h.links.get('plink_1')!.status).toBe('cancelled');
    expect(h.rows[0]!.status).toBe('CANCELLED');
  });
});
