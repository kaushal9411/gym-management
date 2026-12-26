import { getTenantScopedClient, type TenantScopedPrisma } from '../../../infrastructure/database/tenant-scoped-client';
import { MemberInvoiceRepository } from '../repositories/member-invoice.repository';

import { MemberInvoiceService } from './member-invoice.service';

const OPEN_STATUSES = ['UNPAID', 'PARTIALLY_PAID', 'OVERDUE'] as const;

/** Payments whose money (net of refunds) counts as paid towards a membership's dues. PENDING (an unpaid link) does not. */
const PAID_STATUSES = ['SUCCESS', 'PARTIALLY_REFUNDED', 'REFUNDED'] as const;

type Money = { toString(): string };

const MEMBERSHIP_INCLUDE = {
  plan: { select: { name: true, discountPercentage: true, taxPercentage: true } },
  member: { select: { branchId: true, deletedAt: true } },
} as const;

/**
 * What a membership bills in total: the plan price (discount-then-tax, the same formula as the web/mobile
 * `computePlanPrice`), plus the one-off fees snapshotted at assignment (plan joining fee, first-time
 * registration fee), minus the one-off staff discount given at assignment. Never below 0.
 */
export function membershipExpectedTotal(m: {
  priceAtAssignment: Money;
  feesAtAssignment?: Money | null;
  discountAtAssignment?: Money | null;
  plan: { discountPercentage: Money; taxPercentage: Money };
}): number {
  const base = Number(m.priceAtAssignment);
  const planPrice = (base - (base * Number(m.plan.discountPercentage)) / 100) * (1 + Number(m.plan.taxPercentage) / 100);
  const total = planPrice + Number(m.feesAtAssignment ?? 0) - Number(m.discountAtAssignment ?? 0);
  return Math.max(Math.round(total * 100) / 100, 0);
}

/**
 * The one-off fees a NEW assignment bills on top of the plan price: the plan's joining fee, plus the
 * member's own registration fee when this is their very first membership. Renewals, upgrades and
 * transfers create memberships without fees (0), so they never re-charge either.
 */
export function membershipFeesAtAssignment(plan: { joiningFee: Money }, member: { registrationFee?: Money | null; previousMemberships: number }): number {
  const fees = Number(plan.joiningFee) + (member.previousMemberships === 0 ? Number(member.registrationFee ?? 0) : 0);
  return Math.round(fees * 100) / 100;
}

/** A payment's money that stayed with the gym: its final amount minus everything refunded on it. */
function netOf(p: { finalAmount: Money; refunds: { amount: Money }[] }): number {
  return Number(p.finalAmount) - p.refunds.reduce((r, x) => r + Number(x.amount), 0);
}

type ReconcilableMembership = {
  id: string;
  memberId: string;
  status: string;
  priceAtAssignment: Money;
  feesAtAssignment: Money;
  discountAtAssignment: Money;
  plan: { name: string; discountPercentage: Money; taxPercentage: Money };
  member: { branchId: string; deletedAt?: Date | null };
};

/**
 * Keeps one auto-managed "Balance due" invoice per ACTIVE/PENDING membership
 * equal to `membershipExpectedTotal - paid` (paid = SUCCESS and refunded
 * payments, net of refunds). A payment only ever invoices the amount actually
 * received (a PAID receipt), so without this the unpaid remainder of a
 * part-paid (or unpaid) plan lived on no invoice at all and every
 * invoice-based figure — dashboard Outstanding tile, invoice list, finance
 * totals, the member portal's "Pay now" — read 0.
 */
export class MemberBalanceService {
  private readonly db: TenantScopedPrisma;
  private readonly invoices: MemberInvoiceRepository;
  private readonly invoiceService: MemberInvoiceService;

  constructor(private readonly tenantId: string) {
    this.db = getTenantScopedClient(tenantId);
    this.invoices = new MemberInvoiceRepository(this.db);
    this.invoiceService = new MemberInvoiceService(tenantId);
  }

  /**
   * What can still be collected against a membership — the guard behind "a
   * member can never pay twice for one membership". `expected` is the same
   * total `reconcileOne` bills; what's already committed is every
   * PENDING/SUCCESS/refunded payment on it NET of refunds (so a refunded
   * mistake can be re-recorded, but a live payment can't be doubled). It
   * counts PENDING too (unlike the dues), so an open payment link can't be paid twice over.
   * `excludePaymentId` lets an edit to a payment be judged without counting
   * itself. A cancelled/superseded membership, or one received by transfer
   * (already paid by the sender), can't take payments at all — `blocked` says why.
   */
  async collectable(membershipId: string, excludePaymentId?: string): Promise<{ blocked: string | null; remaining: number }> {
    const m = await this.db.membership.findFirst({
      where: { tenantId: this.tenantId, id: membershipId },
      include: { plan: { select: { discountPercentage: true, taxPercentage: true } } },
    });
    if (!m) return { blocked: 'Membership not found.', remaining: 0 };
    if (m.status === 'CANCELLED' || m.status === 'SUPERSEDED') {
      return { blocked: 'This membership is no longer active, so a payment cannot be recorded against it.', remaining: 0 };
    }
    const transferredIn = await this.db.membershipTransfer.findFirst({ where: { tenantId: this.tenantId, toMembershipId: m.id }, select: { id: true } });
    if (transferredIn) return { blocked: 'This membership was transferred from another member and is already paid for.', remaining: 0 };

    const payments = await this.db.memberPayment.findMany({
      where: {
        tenantId: this.tenantId,
        membershipId,
        status: { in: ['PENDING', ...PAID_STATUSES] },
        ...(excludePaymentId ? { id: { not: excludePaymentId } } : {}),
      },
      select: { finalAmount: true, refunds: { select: { amount: true } } },
    });
    const net = payments.reduce((sum, p) => sum + netOf(p), 0);
    return { blocked: null, remaining: Math.round((membershipExpectedTotal(m) - net) * 100) / 100 };
  }

  /** The open balance invoice for a membership, if any. */
  async findOpenBalanceInvoice(membershipId: string): Promise<{ id: string; totalAmount: { toString(): string } } | null> {
    return this.db.memberInvoice.findFirst({
      where: { tenantId: this.tenantId, membershipId, status: { in: [...OPEN_STATUSES] } },
      select: { id: true, totalAmount: true },
    });
  }

  /** Brings every membership of one member in line: create/resize/settle balance invoices, void them for memberships that are no longer live. */
  async reconcileForMember(memberId: string): Promise<void> {
    const memberships = await this.db.membership.findMany({ where: { tenantId: this.tenantId, memberId }, include: MEMBERSHIP_INCLUDE });
    for (const m of memberships) await this.apply(m);
  }

  async reconcile(membershipId: string): Promise<void> {
    const m = await this.db.membership.findFirst({ where: { tenantId: this.tenantId, id: membershipId }, include: MEMBERSHIP_INCLUDE });
    if (m) await this.apply(m);
  }

  /**
   * CANCELLED/SUPERSEDED memberships drop their open balance; EXPIRED ones keep it — the member still owes it.
   * A deleted (or GDPR-erased) member is never billed again: their open balance stays cancelled until a restore.
   */
  private async apply(m: ReconcilableMembership): Promise<void> {
    if (m.status === 'CANCELLED' || m.status === 'SUPERSEDED' || m.member.deletedAt) await this.voidOpenBalance(m.id);
    else await this.reconcileOne(m);
  }

  private async reconcileOne(m: ReconcilableMembership): Promise<void> {
    // A membership received via transfer was paid for by the sender — never invoice the receiver for it.
    const transferredIn = await this.db.membershipTransfer.findFirst({ where: { tenantId: this.tenantId, toMembershipId: m.id }, select: { id: true } });
    if (transferredIn) return;
    // A part-refunded payment still paid what the gym kept (amount − refunds); a fully refunded one paid 0.
    const payments = await this.db.memberPayment.findMany({
      where: { tenantId: this.tenantId, membershipId: m.id, status: { in: [...PAID_STATUSES] } },
      select: { finalAmount: true, refunds: { select: { amount: true } } },
    });
    const paid = payments.reduce((sum, p) => sum + netOf(p), 0);
    const remaining = Math.round((membershipExpectedTotal(m) - paid) * 100) / 100;
    const open = await this.findOpenBalanceInvoice(m.id);

    if (remaining <= 0) {
      if (open) await this.invoices.setStatus(open.id, 'PAID');
      return;
    }
    if (open) {
      if (Number(open.totalAmount) !== remaining) await this.invoices.resizeBalance(this.tenantId, open.id, remaining);
      return;
    }
    await this.invoiceService.createBalanceInvoice({
      memberId: m.memberId,
      branchId: m.member.branchId,
      membershipId: m.id,
      planName: m.plan.name,
      amount: remaining,
    });
  }

  private async voidOpenBalance(membershipId: string): Promise<void> {
    const open = await this.findOpenBalanceInvoice(membershipId);
    if (open) await this.invoices.setStatus(open.id, 'CANCELLED');
  }
}
