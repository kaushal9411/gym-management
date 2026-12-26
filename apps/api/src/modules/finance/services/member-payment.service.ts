import ExcelJS from 'exceljs';

import { ConflictError, NotFoundError, ValidationError } from '../../../core/errors/app-error';
import { ErrorCode } from '../../../core/errors/error-codes';
import { logger } from '../../../core/logging/logger';
import { BUSINESS_CURRENCY_SYMBOL, businessDay } from '../../../core/utils/business-time';
import { redis } from '../../../infrastructure/cache/redis';
import { getTenantScopedClient, type TenantScopedPrisma } from '../../../infrastructure/database/tenant-scoped-client';
import { emitToTenant } from '../../../infrastructure/realtime/socket-server';
import { assertBranchAccess, getBranchAccess } from '../../authentication/middlewares/branch-access.middleware';
import { AuditLogRepository } from '../../authentication/repositories/audit-log.repository';
import type { IamActor } from '../../authentication/utils/actor.util';
import { addDuration } from '../../members/utils/duration.util';
import { decryptMemberContactNullable } from '../../members/utils/member-pii.util';
import { notifyPaymentFailed, notifyPaymentReceived } from '../../tenant-notifications/services/notification-trigger.service';
import type {
  CreatePaymentInput,
  CreatePaymentLinkInput,
  ListPaymentsQuery,
  MemberPaymentDetailDto,
  MemberPaymentListItemDto,
  PaymentLinkDto,
  PaymentsAnalyticsDto,
  PaymentsAnalyticsQuery,
  RefundPaymentInput,
  ResendPaymentLinkNotificationInput,
  UpdatePaymentInput,
} from '../dto/finance.dto';
import { MemberPaymentRepository, type MemberPaymentDetailRow, type MemberPaymentListRow } from '../repositories/member-payment.repository';
import { assembleAnalytics, resolveRanges } from '../utils/payments-analytics.util';

import { MemberBalanceService } from './member-balance.service';
import { MemberInvoiceService } from './member-invoice.service';
import { cancelPaymentLink, createPaymentLink, fetchOrder, fetchPaymentLink, notifyPaymentLink, type RazorpayPaymentLinkStatus } from './razorpay-gateway.service';

/** How long a member's own checkout window is treated as "they are paying right now" before it counts as abandoned. */
const CHECKOUT_WINDOW_MS = 15 * 60_000;
/** A PENDING online payment with no gateway id this long after creation never got a link at all (the gateway call failed). */
const LINK_CREATION_GRACE_MS = 2 * 60_000;

const isLink = (payment: { transactionReference: string | null }) => payment.transactionReference?.startsWith('plink_') ?? false;
const isOrder = (payment: { transactionReference: string | null }) => payment.transactionReference?.startsWith('order_') ?? false;
const sameAmount = (a: number, b: number) => Math.abs(a - b) < 0.01;
/** Money compared in whole paisa, so float noise never lets an extra paisa through (1064.99 + 0.01 tolerance accepted 1065.00). */
const paisa = (n: number) => Math.round(n * 100);
const fitsIn = (amount: number, limit: number) => paisa(amount) <= paisa(limit);
/** How long one member's payment is held for, at most — a crashed request must not block the member for good. */
const MEMBER_LOCK_TTL_SECONDS = 60;
const MEMBER_LOCK_WAIT_MS = 20_000;
/** A second identical payment with no plan or invoice to cap it, this soon after the first, is a double press, not a new payment. */
const DUPLICATE_WINDOW_MS = 30_000;

/** amount − discount + tax, refused when it comes to nothing: a discount that eats the whole amount recorded a ₹0 "paid" payment and a ₹0 PAID invoice. */
function assertPositiveTotal(amount: number, discount: number, tax: number): number {
  const total = paisa(amount - discount + tax) / 100;
  if (total <= 0) throw new ValidationError('The discount is equal to or more than the amount, so there is nothing to collect. Lower the discount.');
  return total;
}

type PendingPayment = Pick<MemberPaymentDetailRow, 'id' | 'status' | 'method' | 'transactionReference' | 'createdAt' | 'invoiceId'>;

function toListDto(row: MemberPaymentListRow, totalRefunded = 0): MemberPaymentListItemDto {
  return {
    id: row.id,
    paymentNumber: row.paymentNumber,
    member: {
      id: row.member.id,
      memberId: row.member.memberId,
      name: `${row.member.firstName} ${row.member.lastName}`.trim(),
    },
    branch: { id: row.branch.id, name: row.branch.name },
    membership: row.membership ? { id: row.membership.id, planName: row.membership.plan.name } : null,
    invoiceId: row.invoiceId,
    amount: row.amount.toString(),
    discount: row.discount.toString(),
    tax: row.tax.toString(),
    finalAmount: row.finalAmount.toString(),
    method: row.method,
    paymentDate: row.paymentDate.toISOString().slice(0, 10),
    transactionReference: row.transactionReference,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    totalRefunded: totalRefunded.toFixed(2),
  };
}

function toDetailDto(row: MemberPaymentDetailRow): MemberPaymentDetailDto {
  const totalRefunded = row.refunds.reduce((sum, r) => sum + Number(r.amount), 0);
  return {
    ...toListDto(row, totalRefunded),
    notes: row.notes,
    updatedAt: row.updatedAt.toISOString(),
    recordedBy: row.recordedByUser ? { id: row.recordedByUser.id, name: row.recordedByUser.name } : null,
    refunds: row.refunds.map((r) => ({
      id: r.id,
      amount: r.amount.toString(),
      reason: r.reason,
      refundedBy: r.refundedByUser ? { id: r.refundedByUser.id, name: r.refundedByUser.name } : null,
      refundedAt: r.refundedAt.toISOString(),
    })),
  };
}

export class MemberPaymentService {
  private readonly db: TenantScopedPrisma;
  private readonly payments: MemberPaymentRepository;
  private readonly invoiceService: MemberInvoiceService;
  private readonly auditLog: AuditLogRepository;

  constructor(private readonly tenantId: string) {
    this.db = getTenantScopedClient(tenantId);
    this.payments = new MemberPaymentRepository(this.db);
    this.invoiceService = new MemberInvoiceService(tenantId);
    this.auditLog = new AuditLogRepository(this.db);
  }

  async list(query: ListPaymentsQuery, actorUserId: string) {
    const restrictToBranchIds = await this.resolveBranchRestriction(actorUserId);
    const [{ items, total }, summary] = await Promise.all([
      this.payments.list(this.tenantId, query, restrictToBranchIds),
      this.payments.listSummary(this.tenantId, query, restrictToBranchIds),
    ]);
    const refunded = await this.payments.refundTotalsByPayment(
      this.tenantId,
      items.map((i) => i.id),
    );
    return {
      items: items.map((row) => toListDto(row, refunded.get(row.id) ?? 0)),
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
      summary: {
        collectedTotal: summary.collectedTotal.toFixed(2),
        refundedTotal: summary.refundedTotal.toFixed(2),
      },
    };
  }

  async analytics(query: PaymentsAnalyticsQuery, actorUserId: string): Promise<PaymentsAnalyticsDto> {
    const restrictToBranchIds = await this.resolveBranchRestriction(actorUserId);
    const { range, previousRange, today } = resolveRanges(query.dateFrom, query.dateTo);
    return assembleAnalytics(await this.payments.analyticsRaw(this.tenantId, range, previousRange, today, query.branchId, restrictToBranchIds));
  }

  async getById(id: string, actorUserId: string): Promise<MemberPaymentDetailDto> {
    return toDetailDto(await this.mustFind(id, actorUserId));
  }

  /**
   * One payment per member at a time: the "still due" check and the insert must not interleave, or three identical requests
   * sent at the same moment all see the full amount as due and all get recorded. Shared with payment links on purpose.
   */
  private async withMemberLock<T>(memberId: string, work: () => Promise<T>): Promise<T> {
    const lock = `member-payment:${this.tenantId}:${memberId}`;
    const giveUpAt = Date.now() + MEMBER_LOCK_WAIT_MS;
    while (!(await redis.set(lock, '1', 'EX', MEMBER_LOCK_TTL_SECONDS, 'NX'))) {
      if (Date.now() > giveUpAt) throw new ConflictError(ErrorCode.CONFLICT, 'Another payment for this member is being saved. Please wait a moment and try again.');
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    try {
      return await work();
    } finally {
      await redis.del(lock);
    }
  }

  private async assertNotDuplicate(memberId: string, finalAmount: number, method: CreatePaymentInput['method'], paymentDate: Date): Promise<void> {
    const recent = await this.db.memberPayment.findMany({
      where: {
        tenantId: this.tenantId,
        memberId,
        method,
        paymentDate,
        // No plan/invoice filter: a successful payment gets its own receipt invoice straight away, so the first press already has one.
        status: { in: ['SUCCESS', 'PENDING'] },
        createdAt: { gte: new Date(Date.now() - DUPLICATE_WINDOW_MS) },
      },
      select: { finalAmount: true },
    });
    if (recent.some((p) => paisa(Number(p.finalAmount)) === paisa(finalAmount))) {
      throw new ConflictError(ErrorCode.CONFLICT, 'The same payment for this member was saved a few seconds ago. If this is a second payment, wait 30 seconds and save it again.');
    }
  }

  async create(input: CreatePaymentInput, actor: IamActor): Promise<MemberPaymentDetailDto> {
    return this.withMemberLock(input.memberId, () => this.createLocked(input, actor));
  }

  private async createLocked(input: CreatePaymentInput, actor: IamActor): Promise<MemberPaymentDetailDto> {
    const member = decryptMemberContactNullable(
      await this.db.member.findFirst({
        where: { tenantId: this.tenantId, id: input.memberId, deletedAt: null },
      }),
    );
    if (!member) throw new NotFoundError('Member not found.');
    const branchId = input.branchId ?? member.branchId;
    await assertBranchAccess(this.tenantId, actor.userId, branchId);

    if (input.membershipId) {
      const membership = await this.db.membership.findFirst({
        where: { tenantId: this.tenantId, id: input.membershipId, memberId: input.memberId },
      });
      if (!membership) throw new NotFoundError('Membership not found for this member.');
    }

    let invoice = null;
    if (input.invoiceId) {
      // The member's own invoice only — the lock above is per member, so another member's invoice would slip past it.
      invoice = await this.db.memberInvoice.findFirst({
        where: { tenantId: this.tenantId, id: input.invoiceId, memberId: input.memberId },
      });
      if (!invoice) throw new NotFoundError('Invoice not found.');
      if (invoice.status === 'CANCELLED') throw new ConflictError(ErrorCode.CONFLICT, 'This invoice was cancelled, so it cannot be paid.');
      // Business rule: prevent duplicate payments for the same invoice.
      const existing = await this.payments.findActiveByInvoice(this.tenantId, input.invoiceId);
      if (existing) throw new ConflictError(ErrorCode.CONFLICT, 'This invoice already has an active payment recorded against it.');
    }

    const discount = input.discount ?? 0;
    const tax = input.tax ?? 0;
    const finalAmount = assertPositiveTotal(input.amount, discount, tax);
    // No date given means today in India — the UTC date is still yesterday until 05:30 IST.
    const paymentDate = input.paymentDate ? new Date(input.paymentDate) : businessDay();
    const status = input.status ?? 'SUCCESS';
    const { membershipId, invoiceId } = await this.resolveDues(input.memberId, input, invoice, finalAmount);
    if (membershipId && (status === 'SUCCESS' || status === 'PENDING')) await this.assertCollectable(membershipId, finalAmount);
    // No plan or invoice means no "still due" limit, so catch the double press here (still inside the member lock).
    if (!membershipId && !invoiceId) await this.assertNotDuplicate(input.memberId, finalAmount, input.method, paymentDate);
    const paymentNumber = await this.payments.nextPaymentNumber(this.tenantId);

    const payment = await this.payments.create({
      tenantId: this.tenantId,
      paymentNumber,
      memberId: input.memberId,
      membershipId,
      invoiceId,
      branchId,
      amount: input.amount,
      discount,
      tax,
      finalAmount,
      method: input.method,
      paymentDate,
      transactionReference: input.transactionReference,
      status,
      notes: input.notes,
      recordedBy: actor.userId,
    });
    await this.audit(actor, 'member_payment.created', payment.id);

    if (status === 'SUCCESS') {
      await this.onPaymentSucceeded(payment, member, branchId);
    } else if (status === 'FAILED') {
      this.emitPaymentUpdated(member.id, `${member.firstName} ${member.lastName}`.trim(), 'FAILED');
      await notifyPaymentFailed(this.tenantId, {
        memberId: member.id,
        memberName: `${member.firstName} ${member.lastName}`.trim(),
        amount: Number(payment.finalAmount).toFixed(2),
        memberEmail: member.email,
      });
    }
    return toDetailDto((await this.payments.findById(this.tenantId, payment.id))!);
  }

  /**
   * "Send Payment Link" — real Razorpay integration, distinct from every
   * other `method` value (CASH/UPI/CREDIT_CARD/DEBIT_CARD/BANK_TRANSFER/
   * CHEQUE), which stay manual/offline entries recorded directly as
   * `SUCCESS` by staff (see `create()` above — untouched by this). Staff
   * never collect card details themselves: this generates a Razorpay
   * Payment Link the member pays on Razorpay's own hosted page. Creates the
   * `MemberPayment` row up front as `PENDING` (so an unpaid link is still
   * visible in the payment list, not silently lost). `verifyStatus` below is
   * what flips it to `SUCCESS`/`FAILED` once the member has paid.
   */
  async createPaymentLink(input: CreatePaymentLinkInput, actor: IamActor): Promise<PaymentLinkDto> {
    // One at a time per member: a double press (or two staff) waits here, then finds the first link and sends that one again.
    return this.withMemberLock(input.memberId, () => this.createOrResendLink(input, actor));
  }

  private async createOrResendLink(input: CreatePaymentLinkInput, actor: IamActor): Promise<PaymentLinkDto> {
    const member = decryptMemberContactNullable(
      await this.db.member.findFirst({
        where: { tenantId: this.tenantId, id: input.memberId, deletedAt: null },
      }),
    );
    if (!member) throw new NotFoundError('Member not found.');
    if (!member.email && !member.phone) {
      throw new ValidationError('This member has no email or phone on file — add one before sending a payment link.');
    }
    const notifyEmail = input.notifyEmail ?? Boolean(member.email);
    const notifySms = input.notifySms ?? Boolean(member.phone);
    if (notifyEmail && !member.email) throw new ValidationError('This member has no email on file — uncheck "Notify by email" or add one first.');
    if (notifySms && !member.phone) throw new ValidationError('This member has no phone on file — uncheck "Notify by SMS" or add one first.');
    const branchId = input.branchId ?? member.branchId;
    await assertBranchAccess(this.tenantId, actor.userId, branchId);

    if (input.membershipId) {
      const membership = await this.db.membership.findFirst({
        where: { tenantId: this.tenantId, id: input.membershipId, memberId: input.memberId },
      });
      if (!membership) throw new NotFoundError('Membership not found for this member.');
    }
    let invoice = null;
    if (input.invoiceId) {
      invoice = await this.db.memberInvoice.findFirst({
        where: { tenantId: this.tenantId, id: input.invoiceId, memberId: input.memberId },
      });
      if (!invoice) throw new NotFoundError('Invoice not found.');
      if (invoice.status === 'PAID') throw new ConflictError(ErrorCode.CONFLICT, 'This invoice is already paid.');
      if (invoice.status === 'CANCELLED') throw new ConflictError(ErrorCode.CONFLICT, 'This invoice was cancelled, so it cannot be paid.');
    }

    const discount = input.discount ?? 0;
    const tax = input.tax ?? 0;
    const finalAmount = Math.max(input.amount - discount + tax, 0);
    if (finalAmount < 1) throw new ValidationError('A payment link must be for at least 1.00.');
    const settings = await this.db.tenantSettings.findUnique({
      where: { tenantId: this.tenantId },
    });
    const currency = (settings?.currency ?? 'INR').toUpperCase();
    const { membershipId, invoiceId } = await this.resolveDues(input.memberId, input, invoice, finalAmount, { strict: true });

    const open = await this.clearWayForNewLink({ memberId: input.memberId, membershipId, invoiceId, finalAmount, actor });
    if (open) return this.sendExistingLink(open.payment, open.link, { notifyEmail, notifySms }, actor);
    if (invoiceId && (await this.payments.findActiveByInvoice(this.tenantId, invoiceId))) {
      throw new ConflictError(ErrorCode.CONFLICT, 'This invoice already has an active payment recorded against it.');
    }
    if (membershipId) await this.assertCollectable(membershipId, finalAmount);
    const paymentNumber = await this.payments.nextPaymentNumber(this.tenantId);

    const payment = await this.payments.create({
      tenantId: this.tenantId,
      paymentNumber,
      memberId: input.memberId,
      membershipId,
      invoiceId,
      branchId,
      amount: input.amount,
      discount,
      tax,
      finalAmount,
      method: 'ONLINE_GATEWAY',
      paymentDate: businessDay(),
      status: 'PENDING',
      notes: input.notes,
      recordedBy: actor.userId,
    });

    let link;
    try {
      link = await createPaymentLink({
        amountInSmallestUnit: Math.round(finalAmount * 100),
        currency,
        description: `Payment ${payment.paymentNumber}`,
        // The payment's own id, not its number: every gym counts from PAY-0001 but they all share one Razorpay account, which refuses a repeated reference.
        referenceId: payment.id,
        customerName: `${member.firstName} ${member.lastName}`.trim(),
        customerEmail: member.email ?? undefined,
        customerContact: member.phone ?? undefined,
        notifyEmail,
        notifySms,
        notes: { memberPaymentId: payment.id, tenantId: this.tenantId },
      });
    } catch (err) {
      // No link exists, so the row must not stay PENDING — it would count as money on its way and block every retry.
      await this.payments.transition(this.tenantId, payment.id, ['PENDING'], { status: 'FAILED' });
      throw err;
    }
    await this.payments.update(payment.id, { transactionReference: link.id });
    await this.audit(actor, 'member_payment.payment_link_created', payment.id);

    return {
      payment: toDetailDto((await this.payments.findById(this.tenantId, payment.id))!),
      shortUrl: link.shortUrl,
      paymentLinkId: link.id,
      notifiedEmail: notifyEmail,
      notifiedSms: notifySms,
      reused: false,
    };
  }

  /**
   * Which dues a payment is for. Callers that only know the member and the amount (mobile, the member page) used to create a
   * payment tied to nothing, so the money came in but the balance stayed due. An invoice names its own membership; with no
   * invoice, the member's open invoices decide. `strict` (payment links) refuses when it can't tell which one is meant.
   */
  private async resolveDues(
    memberId: string,
    input: { membershipId?: string; invoiceId?: string },
    invoice: { membershipId: string | null } | null,
    finalAmount: number,
    options: { strict?: boolean } = {},
  ): Promise<{ membershipId?: string; invoiceId?: string }> {
    if (invoice) {
      if (invoice.membershipId) return { membershipId: invoice.membershipId, invoiceId: input.invoiceId };
      // A manual invoice (locker, shop item) is not plan money — keep the plan only when the amount really is due on it.
      const fitsPlan = input.membershipId ? await this.fitsMembership(input.membershipId, finalAmount) : false;
      return { membershipId: fitsPlan ? input.membershipId : undefined, invoiceId: input.invoiceId };
    }
    if (input.membershipId) return { membershipId: input.membershipId };

    const open = await this.db.memberInvoice.findMany({
      where: { tenantId: this.tenantId, memberId, status: { in: ['UNPAID', 'PARTIALLY_PAID', 'OVERDUE'] } },
      select: { id: true, membershipId: true, totalAmount: true },
    });
    const exact = open.filter((i) => sameAmount(Number(i.totalAmount), finalAmount));
    const match = open.length === 1 ? open[0] : exact.length === 1 ? exact[0] : undefined;
    if (!match) {
      if (options.strict && open.length === 0) {
        // Nothing is due. Naming the plan lets the "already fully paid" rule answer, instead of taking money twice from an out-of-date screen.
        const current = await this.db.membership.findFirst({ where: { tenantId: this.tenantId, memberId, status: 'ACTIVE' }, select: { id: true } });
        return current ? { membershipId: current.id } : {};
      }
      if (options.strict && open.length > 1) {
        throw new ConflictError(
          ErrorCode.CONFLICT,
          `This member has ${open.length} unpaid invoices. Open Payments, then New payment, pick the invoice and send a link for it.`,
        );
      }
      return {};
    }
    const total = Number(match.totalAmount);
    if (match.membershipId) return fitsIn(finalAmount, total) ? { membershipId: match.membershipId } : {};
    return sameAmount(total, finalAmount) ? { invoiceId: match.id } : {};
  }

  private async fitsMembership(membershipId: string, finalAmount: number): Promise<boolean> {
    const { blocked, remaining } = await new MemberBalanceService(this.tenantId).collectable(membershipId);
    return !blocked && fitsIn(finalAmount, remaining);
  }

  /**
   * Deals with online payments already waiting for the same dues, so "Send payment link" works every time it is pressed.
   * Returns the open link when it asks for the same money (send it again, don't create a second), replaces one for a
   * different amount, and drops dead ones. Two part-payments that both fit what is due are left alone.
   */
  private async clearWayForNewLink(params: {
    memberId: string;
    membershipId?: string;
    invoiceId?: string;
    finalAmount: number;
    actor: IamActor;
  }): Promise<{ payment: MemberPaymentDetailRow; link: RazorpayPaymentLinkStatus } | null> {
    const pending = await this.payments.findPendingOnline(this.tenantId, params.memberId, params);
    for (const payment of pending) {
      const { status, link } = await this.refreshOnlinePayment(payment, { notify: false });
      if (status === 'SUCCESS') {
        throw new ConflictError(ErrorCode.CONFLICT, `The member has already paid this online (${payment.paymentNumber}). Refresh the page to see it.`);
      }
      if (status !== 'PENDING') continue;

      const onSameInvoice = Boolean(params.invoiceId) && payment.invoiceId === params.invoiceId;
      const fits = !onSameInvoice && params.membershipId ? await this.fitsMembership(params.membershipId, params.finalAmount) : false;
      if (fits) continue;
      if (!link) {
        throw new ConflictError(ErrorCode.CONFLICT, 'The member is paying this online right now. Please try again in a few minutes.');
      }
      if (sameAmount(Number(payment.finalAmount), params.finalAmount)) return { payment, link };
      await this.cancelOnlinePayment(payment);
      await this.audit(params.actor, 'member_payment.payment_link_replaced', payment.id);
    }
    return null;
  }

  private async sendExistingLink(
    payment: MemberPaymentDetailRow,
    link: RazorpayPaymentLinkStatus,
    notify: { notifyEmail: boolean; notifySms: boolean },
    actor: IamActor,
  ): Promise<PaymentLinkDto> {
    // The link itself is fine either way — a channel that fails is reported as not sent instead of failing the whole request.
    const send = async (wanted: boolean, medium: 'email' | 'sms') => {
      if (!wanted) return false;
      try {
        await notifyPaymentLink(link.id, medium);
        return true;
      } catch (err) {
        logger.warn('payment link could not be re-sent', { tenantId: this.tenantId, paymentId: payment.id, medium, message: (err as Error).message });
        return false;
      }
    };
    const notifiedEmail = await send(notify.notifyEmail, 'email');
    const notifiedSms = await send(notify.notifySms, 'sms');
    await this.audit(actor, 'member_payment.payment_link_resent', payment.id);
    return { payment: toDetailDto(payment), shortUrl: link.shortUrl, paymentLinkId: link.id, notifiedEmail, notifiedSms, reused: true };
  }

  /** Cancels a PENDING online payment AND its Razorpay link — otherwise the member could still pay a payment we show as cancelled. */
  async cancelOnlinePayment(payment: PendingPayment): Promise<void> {
    // Claimed first: Razorpay's own "link cancelled" webhook can arrive before this call returns and would report a failed payment to the member.
    if (!(await this.payments.transition(this.tenantId, payment.id, ['PENDING'], { status: 'CANCELLED' }))) {
      throw new ConflictError(ErrorCode.CONFLICT, 'This payment was just updated. Refresh the page and try again.');
    }
    if (!isLink(payment)) return;
    try {
      await cancelPaymentLink(payment.transactionReference!);
    } catch (err) {
      const link = await fetchPaymentLink(payment.transactionReference!).catch(() => null);
      if (link?.status === 'expired' || link?.status === 'cancelled') return; // nothing left to pay — exactly what we wanted
      await this.payments.transition(this.tenantId, payment.id, ['CANCELLED'], { status: 'PENDING' });
      if (link?.status === 'paid') {
        await this.applyWebhookOutcome(payment.id, 'paid', link.razorpayPaymentId ?? undefined);
        throw new ConflictError(ErrorCode.CONFLICT, 'The member has already paid this link, so it cannot be cancelled.');
      }
      throw err;
    }
  }

  /** Asks Razorpay what really happened to a PENDING online payment and records the answer. `link` comes back while a payment link is still open. */
  async refreshOnlinePayment(
    payment: PendingPayment,
    options: { notify: boolean },
  ): Promise<{ status: MemberPaymentDetailRow['status']; link?: RazorpayPaymentLinkStatus }> {
    if (payment.method !== 'ONLINE_GATEWAY' || payment.status !== 'PENDING') return { status: payment.status };
    const age = Date.now() - payment.createdAt.getTime();
    const current = async () => (await this.payments.findById(this.tenantId, payment.id))!.status;

    if (isLink(payment)) {
      const link = await fetchPaymentLink(payment.transactionReference!);
      if (link.status === 'paid') {
        await this.applyWebhookOutcome(payment.id, 'paid', link.razorpayPaymentId ?? undefined);
        return { status: await current() };
      }
      if (link.status === 'expired' || link.status === 'cancelled') {
        if (options.notify) await this.applyWebhookOutcome(payment.id, 'failed');
        else await this.payments.transition(this.tenantId, payment.id, ['PENDING'], { status: 'FAILED' });
        return { status: await current() };
      }
      return { status: 'PENDING', link };
    }
    if (isOrder(payment)) {
      // The member's own checkout window. Closing it tells us nothing, so ask — and let go of one that was abandoned.
      const order = await fetchOrder(payment.transactionReference!);
      if (order.status === 'paid') {
        // A paid renewal must also extend the plan, which only the member's own confirm step does — leave it visible.
        if (payment.invoiceId) await this.applyWebhookOutcome(payment.id, 'paid');
        return { status: await current() };
      }
      if (age < CHECKOUT_WINDOW_MS) return { status: 'PENDING' };
    } else if (payment.transactionReference || age < LINK_CREATION_GRACE_MS) {
      return { status: 'PENDING' };
    }
    await this.payments.transition(this.tenantId, payment.id, ['PENDING'], { status: 'FAILED' });
    return { status: await current() };
  }

  /** Staff-triggered resend of Razorpay's own Payment Link notification (e.g. the member says they never got the SMS) — doesn't cancel/recreate the link. */
  async resendPaymentLinkNotification(id: string, input: ResendPaymentLinkNotificationInput, actor: IamActor): Promise<void> {
    const payment = await this.mustFind(id, actor.userId);
    if (payment.method !== 'ONLINE_GATEWAY' || payment.status !== 'PENDING' || !isLink(payment)) {
      throw new ConflictError(ErrorCode.CONFLICT, 'This payment has no active payment link to resend.');
    }
    await notifyPaymentLink(payment.transactionReference!, input.medium);
    await this.audit(actor, `member_payment.payment_link_resent_${input.medium}`, id);
  }

  async update(id: string, input: UpdatePaymentInput, actor: IamActor): Promise<MemberPaymentDetailDto> {
    const { member } = await this.mustFind(id, actor.userId);
    return this.withMemberLock(member.id, () => this.updateLocked(id, input, actor));
  }

  private async updateLocked(id: string, input: UpdatePaymentInput, actor: IamActor): Promise<MemberPaymentDetailDto> {
    const existing = await this.mustFind(id, actor.userId);
    if (existing.status === 'REFUNDED' || existing.status === 'PARTIALLY_REFUNDED') {
      throw new ConflictError(ErrorCode.CONFLICT, 'A refunded payment cannot be edited.');
    }

    const amount = input.amount ?? Number(existing.amount);
    const discount = input.discount ?? Number(existing.discount);
    const tax = input.tax ?? Number(existing.tax);
    const repriced = input.amount !== undefined || input.discount !== undefined || input.tax !== undefined;
    const finalAmount = repriced ? assertPositiveTotal(amount, discount, tax) : Math.max(amount - discount + tax, 0);
    const wasSuccess = existing.status === 'SUCCESS';

    // Editing can re-aim, re-price or re-activate a payment — hold it to the same "never more than is due" rule as recording one.
    const touchesMoney = input.amount !== undefined || input.discount !== undefined || input.tax !== undefined || input.status !== undefined || input.membershipId !== undefined;
    const nextMembershipId = input.membershipId === undefined ? (existing.membership?.id ?? null) : input.membershipId;
    const nextStatus = input.status ?? existing.status;
    if (touchesMoney && nextMembershipId && (nextStatus === 'SUCCESS' || nextStatus === 'PENDING')) {
      await this.assertCollectable(nextMembershipId, finalAmount, id);
    }

    await this.payments.update(id, {
      membershipId: input.membershipId,
      branchId: input.branchId,
      amount: input.amount,
      discount: input.discount,
      tax: input.tax,
      finalAmount,
      method: input.method,
      paymentDate: input.paymentDate ? new Date(input.paymentDate) : undefined,
      transactionReference: input.transactionReference,
      status: input.status,
      notes: input.notes,
    });
    await this.audit(actor, 'member_payment.updated', id);

    const updated = await this.mustFind(id, actor.userId);
    if (wasSuccess || updated.status === 'SUCCESS') await this.syncIncomeForPayment(updated);
    if (!wasSuccess && updated.status === 'SUCCESS') {
      const member = decryptMemberContactNullable(
        await this.db.member.findFirst({
          where: { tenantId: this.tenantId, id: updated.member.id },
        }),
      );
      await this.onPaymentSucceeded(updated, member!, updated.branch.id);
    }
    return toDetailDto((await this.payments.findById(this.tenantId, id))!);
  }

  async cancel(id: string, actor: IamActor): Promise<void> {
    const { member } = await this.mustFind(id, actor.userId);
    await this.withMemberLock(member.id, () => this.cancelLocked(id, actor));
  }

  private async cancelLocked(id: string, actor: IamActor): Promise<void> {
    const payment = await this.mustFind(id, actor.userId);
    if (payment.status === 'REFUNDED' || payment.status === 'PARTIALLY_REFUNDED') {
      throw new ConflictError(ErrorCode.CONFLICT, 'A refunded payment cannot be cancelled.');
    }
    if (payment.status === 'CANCELLED') throw new ConflictError(ErrorCode.CONFLICT, 'This payment is already cancelled.');
    if (payment.method === 'ONLINE_GATEWAY' && payment.status === 'PENDING') await this.cancelOnlinePayment(payment);
    else await this.payments.update(id, { status: 'CANCELLED' });
    await this.syncIncomeForPayment((await this.payments.findById(this.tenantId, id))!);
    await this.releaseInvoiceOfCancelled(payment);
    // The money no longer counts, so the plan's balance due comes back.
    if (payment.membership) await new MemberBalanceService(this.tenantId).reconcile(payment.membership.id);
    await this.audit(actor, 'member_payment.cancelled', id);
  }

  /**
   * A cancelled payment must not leave its invoice saying PAID. The receipt the payment made for itself (created after it, or a
   * plan's balance invoice it was turned into) is cancelled — the balance reconcile issues a fresh one for what is still due.
   * An invoice that existed before the payment (a manual bill) is opened again, unless another payment still covers it —
   * or the member is deleted/erased: their open bills were cancelled on delete, so this one is cancelled too.
   */
  private async releaseInvoiceOfCancelled(payment: MemberPaymentDetailRow): Promise<void> {
    if (!payment.invoiceId) return;
    const invoice = await this.db.memberInvoice.findFirst({
      where: { tenantId: this.tenantId, id: payment.invoiceId },
      select: { id: true, status: true, membershipId: true, createdAt: true },
    });
    if (!invoice || invoice.status !== 'PAID') return;
    if (await this.payments.findActiveByInvoice(this.tenantId, invoice.id)) return;
    const ownReceipt = Boolean(invoice.membershipId) || invoice.createdAt.getTime() >= payment.createdAt.getTime();
    const member = await this.db.member.findFirst({ where: { tenantId: this.tenantId, id: payment.member.id }, select: { deletedAt: true } });
    await this.invoiceService.markStatus(invoice.id, ownReceipt || member?.deletedAt ? 'CANCELLED' : 'UNPAID');
  }

  /**
   * "Check payment status" — for CASH/UPI/etc this is just an authoritative
   * read of the stored status (there's nothing to poll). For a PENDING
   * ONLINE_GATEWAY payment (a Payment Link staff sent to a member), this is
   * the real integration seam: no public webhook URL exists in local dev, so
   * staff clicking "Check status" polls Razorpay's own record of the
   * Payment Link and flips the payment to SUCCESS/FAILED accordingly.
   */
  async verifyStatus(id: string, actor: IamActor): Promise<{ status: MemberPaymentDetailRow['status']; verifiedAt: string }> {
    const payment = await this.mustFind(id, actor.userId);
    const { status } = await this.refreshOnlinePayment(payment, { notify: true });
    if (payment.status === 'PENDING' && status === 'SUCCESS') await this.audit(actor, 'member_payment.payment_link_paid', id);
    if (payment.status === 'PENDING' && status === 'FAILED') await this.audit(actor, 'member_payment.payment_link_failed', id);
    return { status, verifiedAt: new Date().toISOString() };
  }

  /**
   * Real-time counterpart to `verifyStatus`'s manual poll — called by the
   * Razorpay webhook (`razorpay-webhook.controller.ts`) once its signature
   * is verified, so a payment link resolves the moment Razorpay reports it
   * instead of waiting for staff to click "Check status". No staff actor
   * exists here (Razorpay calls this directly), so unlike `verifyStatus`
   * this bypasses `mustFind`'s branch-access check and skips the audit-log
   * entry — the webhook's own verified signature is the trust boundary.
   */
  async applyWebhookOutcome(paymentId: string, outcome: 'paid' | 'failed', razorpayPaymentId?: string): Promise<void> {
    const payment = await this.payments.findById(this.tenantId, paymentId);
    if (!payment) return;

    if (outcome === 'paid') {
      // Razorpay says the money arrived, so a payment we had already given up on (FAILED/CANCELLED) is recorded too — it must never be lost.
      const won = await this.payments.transition(this.tenantId, paymentId, ['PENDING', 'FAILED', 'CANCELLED'], {
        status: 'SUCCESS',
        transactionReference: razorpayPaymentId ?? payment.transactionReference ?? undefined,
      });
      if (!won) return; // already resolved, or a retried/duplicate webhook delivery — idempotent no-op
      const updated = (await this.payments.findById(this.tenantId, paymentId))!;
      const member = decryptMemberContactNullable(
        await this.db.member.findFirst({
          where: { tenantId: this.tenantId, id: updated.member.id },
        }),
      );
      if (member) await this.onPaymentSucceeded(updated, member, updated.branch.id);
    } else {
      if (!(await this.payments.transition(this.tenantId, paymentId, ['PENDING'], { status: 'FAILED' }))) return;
      const member = decryptMemberContactNullable(
        await this.db.member.findFirst({
          where: { tenantId: this.tenantId, id: payment.member.id },
        }),
      );
      if (member) {
        this.emitPaymentUpdated(member.id, `${member.firstName} ${member.lastName}`.trim(), 'FAILED');
        await notifyPaymentFailed(this.tenantId, {
          memberId: member.id,
          memberName: `${member.firstName} ${member.lastName}`.trim(),
          amount: Number(payment.finalAmount).toFixed(2),
          memberEmail: member.email,
        });
      }
    }
  }

  /** Throws unless `finalAmount` still fits what is due on the membership — the one place the "no double payment" rule lives. */
  private async assertCollectable(membershipId: string, finalAmount: number, excludePaymentId?: string): Promise<void> {
    const { blocked, remaining } = await new MemberBalanceService(this.tenantId).collectable(membershipId, excludePaymentId);
    if (blocked) throw new ConflictError(ErrorCode.CONFLICT, blocked);
    if (!fitsIn(finalAmount, remaining)) {
      const waiting = await this.db.memberPayment.findFirst({
        where: { tenantId: this.tenantId, membershipId, method: 'ONLINE_GATEWAY', status: 'PENDING', ...(excludePaymentId ? { id: { not: excludePaymentId } } : {}) },
        select: { paymentNumber: true, finalAmount: true },
        orderBy: { createdAt: 'desc' },
      });
      if (waiting) {
        throw new ConflictError(
          ErrorCode.CONFLICT,
          `An online payment of ${Number(waiting.finalAmount).toFixed(2)} (${waiting.paymentNumber}) is still waiting for the member. Cancel that payment first, then try again.`,
        );
      }
      throw new ConflictError(
        ErrorCode.CONFLICT,
        paisa(remaining) <= 0
          ? 'This membership is already fully paid — a second payment for it can\'t be recorded.'
          : `This payment is more than what is still due on this membership (${remaining.toFixed(2)}).`,
      );
    }
  }

  /**
   * Keeps the auto-created MEMBERSHIP_FEE income row equal to its payment:
   * a payment that counts as received (SUCCESS / refunded states) has a live
   * row with its current amount, date and branch; one that no longer counts
   * (cancelled, failed, back to pending) has its row soft-deleted. Without
   * this an edited or cancelled payment left the revenue ledger stale.
   */
  private async syncIncomeForPayment(payment: MemberPaymentDetailRow): Promise<void> {
    const income = await this.db.income.findFirst({ where: { tenantId: this.tenantId, sourcePaymentId: payment.id } });
    if (!income) return;
    const counts = payment.status === 'SUCCESS' || payment.status === 'PARTIALLY_REFUNDED' || payment.status === 'REFUNDED';
    await this.db.income.update({
      where: { id: income.id },
      data: counts
        ? { amount: payment.finalAmount, incomeDate: payment.paymentDate, branchId: payment.branch.id, deletedAt: null }
        : { deletedAt: income.deletedAt ?? new Date() },
    });
  }

  /** "Refunds must create financial history" — always a NEW row, the original payment is never mutated beyond its status flag. */
  async refund(id: string, input: RefundPaymentInput, actor: IamActor): Promise<MemberPaymentDetailDto> {
    const payment = await this.mustFind(id, actor.userId);
    if (payment.status !== 'SUCCESS' && payment.status !== 'PARTIALLY_REFUNDED') {
      throw new ConflictError(ErrorCode.CONFLICT, 'Only a successful payment can be refunded.');
    }

    const alreadyRefunded = await this.payments.sumRefunded(this.tenantId, id);
    const finalAmount = Number(payment.finalAmount);
    const remaining = finalAmount - alreadyRefunded;
    const refundAmount = input.amount ?? remaining;
    if (refundAmount <= 0 || refundAmount > remaining + 0.001) {
      const settings = await this.db.tenantSettings.findUnique({ where: { tenantId: this.tenantId }, select: { currencySymbol: true } });
      const symbol = settings?.currencySymbol ?? BUSINESS_CURRENCY_SYMBOL;
      throw new ValidationError(`Refund amount must be between 0 and the remaining refundable balance (${symbol}${remaining.toFixed(2)}).`);
    }

    await this.payments.createRefund({
      tenantId: this.tenantId,
      paymentId: id,
      amount: refundAmount,
      reason: input.reason,
      refundedBy: actor.userId,
    });

    const newTotal = alreadyRefunded + refundAmount;
    const isFullyRefunded = newTotal >= finalAmount - 0.001;
    await this.payments.update(id, { status: isFullyRefunded ? 'REFUNDED' : 'PARTIALLY_REFUNDED' });
    await this.audit(actor, 'member_payment.refunded', id);
    // A refund changes what still counts as paid, so the plan's balance invoice has to follow it.
    if (payment.membership) await new MemberBalanceService(this.tenantId).reconcile(payment.membership.id);

    return toDetailDto((await this.payments.findById(this.tenantId, id))!);
  }

  async exportCsv(query: Partial<ListPaymentsQuery>, actorUserId: string): Promise<string> {
    const restrictToBranchIds = await this.resolveBranchRestriction(actorUserId);
    const { items: rawItems } = await this.payments.list(this.tenantId, { page: 1, limit: 10_000, sortBy: 'paymentDate', sortDir: 'desc', ...query }, restrictToBranchIds);
    const items = rawItems.map((row) => toListDto(row));
    const escape = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const header = 'Payment Number,Member,Amount,Discount,Tax,Final Amount,Method,Payment Date,Status,Transaction Reference';
    const rows = items.map((row) =>
      [row.paymentNumber, row.member.name, row.amount, row.discount, row.tax, row.finalAmount, row.method, row.paymentDate, row.status, row.transactionReference ?? '']
        .map((v) => escape(String(v)))
        .join(','),
    );
    return [header, ...rows].join('\n');
  }

  async exportExcel(query: Partial<ListPaymentsQuery>, actorUserId: string): Promise<ExcelJS.Buffer> {
    const restrictToBranchIds = await this.resolveBranchRestriction(actorUserId);
    const { items: rawItems } = await this.payments.list(this.tenantId, { page: 1, limit: 10_000, sortBy: 'paymentDate', sortDir: 'desc', ...query }, restrictToBranchIds);
    const items = rawItems.map((row) => toListDto(row));
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Payments');
    sheet.columns = [
      { header: 'Payment Number', key: 'paymentNumber', width: 16 },
      { header: 'Member', key: 'member', width: 24 },
      { header: 'Final Amount', key: 'finalAmount', width: 14 },
      { header: 'Method', key: 'method', width: 16 },
      { header: 'Payment Date', key: 'paymentDate', width: 14 },
      { header: 'Status', key: 'status', width: 14 },
      { header: 'Reference', key: 'reference', width: 20 },
    ];
    sheet.getRow(1).font = { bold: true };
    for (const row of items) {
      sheet.addRow({
        paymentNumber: row.paymentNumber,
        member: row.member.name,
        finalAmount: Number(row.finalAmount),
        method: row.method,
        paymentDate: row.paymentDate,
        status: row.status,
        reference: row.transactionReference ?? '',
      });
    }
    return workbook.xlsx.writeBuffer();
  }

  // ── internals ───────────────────────────────────────────────────────────

  private async mustFind(id: string, actorUserId: string): Promise<MemberPaymentDetailRow> {
    const payment = await this.payments.findById(this.tenantId, id);
    if (!payment) throw new NotFoundError('Payment not found.');
    await assertBranchAccess(this.tenantId, actorUserId, payment.branch.id);
    return payment;
  }

  /** Pushes the change to every open staff tab of this tenant so dashboards, lists and the member page refresh without polling. */
  private emitPaymentUpdated(memberId: string, memberName: string, status: 'SUCCESS' | 'FAILED', amount?: number): void {
    emitToTenant(this.tenantId, 'payment:updated', { memberId, memberName, status, amount });
  }

  private async resolveBranchRestriction(actorUserId: string): Promise<string[] | undefined> {
    const access = await getBranchAccess(this.tenantId, actorUserId);
    return access.allBranches ? undefined : access.branchIds;
  }

  /**
   * Business rules: "every successful membership payment automatically
   * generates an invoice" (only when no invoice was already attached at
   * creation — an invoice-settling payment already has one) + auto-records
   * a `MEMBERSHIP_FEE` income row so the revenue ledger stays in sync with
   * cash actually received.
   */
  private async onPaymentSucceeded(payment: MemberPaymentDetailRow, member: { firstName: string; lastName: string; email: string | null }, branchId: string): Promise<void> {
    const balance = new MemberBalanceService(this.tenantId);
    if (!payment.invoiceId) {
      const items = [
        {
          description: payment.membership ? `Membership payment — ${payment.membership.plan.name}` : 'Membership payment',
          quantity: 1,
          unitPrice: Number(payment.amount),
        },
      ];
      // Threaded through from the Payment row itself (not re-derived from
      // the plan) so `subtotal - discountAmount + taxAmount` always equals
      // `Payment.finalAmount` exactly, by construction — see
      // `MemberInvoiceService#generateForPayment`'s doc comment.
      const taxAmount = Number(payment.tax);
      const discountAmount = Number(payment.discount);
      // A payment that covers the membership's whole open "Balance due"
      // invoice becomes that invoice's itemized receipt instead of leaving a
      // second PAID invoice for the same money next to it.
      const openBalance = payment.membership ? await balance.findOpenBalanceInvoice(payment.membership.id) : null;
      if (openBalance && Number(payment.finalAmount) >= Number(openBalance.totalAmount) - 0.01) {
        await this.invoiceService.settleBalanceWithReceipt(openBalance.id, {
          items,
          taxAmount,
          discountAmount,
        });
        await this.payments.update(payment.id, { invoiceId: openBalance.id });
      } else {
        const invoice = await this.invoiceService.generateForPayment({
          memberId: payment.member.id,
          branchId,
          items,
          taxAmount,
          discountAmount,
          paymentDate: payment.paymentDate,
        });
        await this.payments.update(payment.id, { invoiceId: invoice.id });
      }
    } else {
      await this.invoiceService.markStatus(payment.invoiceId, 'PAID');
    }

    // Any successful payment — staff-recorded CASH/UPI, a Payment Link, or
    // the member's own self-service checkout — activates a still-PENDING
    // membership early instead of making them wait out the scheduler's
    // daily `startDate <= now` sweep. No-op if the member has no PENDING
    // membership (the normal case).
    await this.activatePendingMembershipIfAny(payment.member.id);
    if (payment.membership) await balance.reconcile(payment.membership.id);

    const existingIncome = await this.db.income.findFirst({
      where: { tenantId: this.tenantId, sourcePaymentId: payment.id },
    });
    if (existingIncome?.deletedAt) await this.syncIncomeForPayment(payment); // payment came back to life — bring its income row back with it
    if (!existingIncome) {
      await this.db.income.create({
        data: {
          tenantId: this.tenantId,
          category: 'MEMBERSHIP_FEE',
          amount: payment.finalAmount,
          incomeDate: payment.paymentDate,
          branchId,
          description: `Payment ${payment.paymentNumber} — ${member.firstName} ${member.lastName}`.trim(),
          sourcePaymentId: payment.id,
        },
      });
    }

    const settings = await this.db.tenantSettings.findUnique({
      where: { tenantId: this.tenantId },
    });
    const totalPaid = payment.membership ? await this.payments.sumSuccessForMembership(this.tenantId, payment.membership.id) : Number(payment.finalAmount);
    const openAfter = payment.membership ? await balance.findOpenBalanceInvoice(payment.membership.id) : null;
    const dueAmount = openAfter ? Number(openAfter.totalAmount) : 0;
    this.emitPaymentUpdated(payment.member.id, `${member.firstName} ${member.lastName}`.trim(), 'SUCCESS', Number(payment.finalAmount));

    await notifyPaymentReceived(this.tenantId, {
      memberId: payment.member.id,
      memberName: `${member.firstName} ${member.lastName}`.trim(),
      amount: Number(payment.finalAmount).toFixed(2),
      paymentNumber: payment.paymentNumber,
      memberEmail: member.email,
      receipt: {
        paymentDate: payment.paymentDate.toLocaleDateString('en-IN', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
        }),
        method: payment.method,
        currencySymbol: settings?.currencySymbol ?? '₹',
        amountPaid: Number(payment.finalAmount),
        discount: Number(payment.discount) || undefined,
        tax: Number(payment.tax) || undefined,
        totalPaid,
        dueAmount,
        membershipPlanName: payment.membership?.plan.name ?? null,
        membershipValidTill: payment.membership
          ? payment.membership.endDate.toLocaleDateString('en-IN', {
              day: '2-digit',
              month: 'short',
              year: 'numeric',
            })
          : null,
        transactionReference: payment.transactionReference,
      },
    });
  }

  /**
   * `MembershipStatus.PENDING` means "assigned with a future `startDate`,
   * not yet in effect" (see schema comment) — ordinarily the scheduler's
   * daily `startDate <= now` sweep (`membership.handlers.ts`) is what flips
   * it to `ACTIVE`. Settling an outstanding invoice shouldn't make a member
   * wait that out: `startDate` moves to today and `endDate` is recomputed
   * from the plan's own duration, so they get their full paid period
   * starting from when they actually paid, not a shortened one from the
   * original (now moot) start date. "One active/pending membership per
   * member" is already an enforced invariant elsewhere, so there's at most
   * one row to find here.
   */
  private async activatePendingMembershipIfAny(memberId: string): Promise<void> {
    const pending = await this.db.membership.findFirst({
      where: { tenantId: this.tenantId, memberId, status: 'PENDING' },
      include: { plan: true },
    });
    if (!pending) return;

    const startDate = new Date();
    const endDate = addDuration(startDate, pending.plan.durationValue, pending.plan.durationType);
    await this.db.membership.update({
      where: { id: pending.id },
      data: { status: 'ACTIVE', startDate, endDate },
    });
  }

  private async audit(actor: IamActor, action: string, entityId: string): Promise<void> {
    await this.auditLog.record({
      tenantId: this.tenantId,
      actorUserId: actor.userId,
      actorRole: actor.role,
      action,
      entityType: 'member_payment',
      entityId,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
    });
  }
}
