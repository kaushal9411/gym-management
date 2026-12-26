import { beforeEach, describe, expect, it, vi } from 'vitest';

const repo = { findDetail: vi.fn(), update: vi.fn(), softDelete: vi.fn() };
const audit = { record: vi.fn() };
const del = () => ({ deleteMany: vi.fn().mockResolvedValue({ count: 0 }) });
const upd = () => ({ updateMany: vi.fn().mockResolvedValue({ count: 0 }) });
const db = {
  memberSession: del(), memberVerification: del(), memberCredential: del(), memberDocument: del(),
  memberInvoice: upd(), memberPaymentRefund: upd(), income: upd(),
  memberPayment: { ...upd(), findMany: vi.fn().mockResolvedValue([]) },
};

vi.mock('../../../infrastructure/database/tenant-scoped-client', () => ({ getTenantScopedClient: () => db }));
vi.mock('../repositories/member.repository', () => ({ MemberRepository: vi.fn(() => repo) }));
vi.mock('../../authentication/repositories/audit-log.repository', () => ({ AuditLogRepository: vi.fn(() => audit) }));

import { GDPR_ERASED_NOTE, MemberGdprService } from './member-gdpr.service';

const actor = { userId: 'u1', role: 'OWNER', ipAddress: '1.1.1.1', userAgent: 'vitest' } as never;

/** Erasing a member must also cancel their open invoices (same step as a normal delete) and say so in the audit. */
describe('MemberGdprService.eraseData', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    repo.findDetail.mockResolvedValue({ id: 'm1' });
  });

  it('scrubs personal data, cancels open invoices and records the count', async () => {
    repo.softDelete.mockResolvedValue(2);
    await new MemberGdprService('t1').eraseData('m1', actor);

    const scrub = repo.update.mock.calls[0]![1];
    expect(scrub).toMatchObject({ firstName: 'Erased', lastName: 'Member', email: null, phone: null, notes: GDPR_ERASED_NOTE });
    expect(repo.softDelete).toHaveBeenCalledWith('t1', 'm1');
    // Personal data is gone before the invoices are touched.
    expect(repo.update.mock.invocationCallOrder[0]!).toBeLessThan(repo.softDelete.mock.invocationCallOrder[0]!);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'member.gdpr_erased', entityId: 'm1', after: { cancelledInvoices: 2 } }));
  });

  it("wipes free text on the member's invoices, payments, refunds and income rows but keeps the money", async () => {
    repo.softDelete.mockResolvedValue(0);
    db.memberPayment.findMany.mockResolvedValue([{ id: 'p1', paymentNumber: 'PAY-0001' }]);
    await new MemberGdprService('t1').eraseData('m1', actor);
    expect(db.memberInvoice.updateMany).toHaveBeenCalledWith({ where: { tenantId: 't1', memberId: 'm1', notes: { not: null } }, data: { notes: null } });
    expect(db.memberPayment.updateMany).toHaveBeenCalledWith({ where: { tenantId: 't1', memberId: 'm1', notes: { not: null } }, data: { notes: null } });
    expect(db.memberPaymentRefund.updateMany).toHaveBeenCalledWith({ where: { tenantId: 't1', paymentId: { in: ['p1'] }, reason: { not: null } }, data: { reason: null } });
    expect(db.income.updateMany).toHaveBeenCalledWith({ where: { tenantId: 't1', sourcePaymentId: 'p1' }, data: { description: 'Payment PAY-0001' } });
  });

  it('leaves the audit detail out when nothing was open', async () => {
    repo.softDelete.mockResolvedValue(0);
    await new MemberGdprService('t1').eraseData('m1', actor);
    expect(audit.record.mock.calls[0]![0]).not.toHaveProperty('after');
  });

  it('does nothing for an unknown member', async () => {
    repo.findDetail.mockResolvedValue(null);
    await expect(new MemberGdprService('t1').eraseData('nope', actor)).rejects.toThrow('Member not found.');
    expect(repo.softDelete).not.toHaveBeenCalled();
  });
});
