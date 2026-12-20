import { randomUUID } from 'node:crypto';

import type { PaymentMode, SubscriptionHistoryAction } from '@prisma/client';

import { env } from '../../../config/env';
import { AppError, ConflictError, NotFoundError, ValidationError } from '../../../core/errors/app-error';
import { ErrorCode } from '../../../core/errors/error-codes';
import { eventBus } from '../../../core/events/event-bus';
import { presignGetUrl, uploadDataUrl } from '../../../core/storage/storage.service';
import { getTenantScopedClient, type TenantScopedPrisma } from '../../../infrastructure/database/tenant-scoped-client';
import { invoiceEmail } from '../../../infrastructure/mail/templates/billing-templates';
import { adminAuditLogRepository } from '../../admin-audit/repositories/admin-audit-log.repository';
import { adminPaymentRepository } from '../../admin-payments/repositories/admin-payment.repository';
import { adminPlanRepository } from '../../admin-plans/repositories/admin-plan.repository';
import { getPlatformName } from '../../admin-settings/services/platform-config.service';
import { createPaymentLink, fetchPaymentLink, notifyPaymentLink } from '../../finance/services/razorpay-gateway.service';
import { InvoiceService } from '../../invoice/services/invoice.service';
import { addBillingPeriod } from '../../onboarding/utils/billing-period';
import { SubscriptionRepository } from '../../subscription/repositories/subscription.repository';
import { CHANNEL_GATE_DENIAL_MESSAGE, sendGatedEmail } from '../../tenant-notifications/services/channel-gate.service';
import { tenantService } from '../../tenants/service/tenant.service';
import { adminTenantRepository } from '../repositories/admin-tenant.repository';
import { applyOverridesToPlan, parseOverrides } from '../utils/tenant-limits.util';

export type ChangePlanMode = 'manual' | 'payment_link';

export interface ManualPaymentInput {
  paymentMode: PaymentMode;
  /** Date string (e.g. "2026-09-05") the money actually changed hands — may be in the past. */
  paymentDate: string;
  /** Overrides the plan's own price when the amount actually received differs — defaults to the generated invoice's total. */
  amount?: number;
  /** A `data:image/...;base64,...` screenshot/proof of payment — stored `private`, never a permanent public URL. */
  proofDataUrl?: string;
  notes?: string;
}

function portalPath(tenantSlug: string, path: string): string {
  return `http://${tenantSlug}.${env.platformDomain}${path}`;
}

/**
 * Platform billing actions for a single tenant, driven from the Super Admin
 * Tenant Detail page — FitCloud collecting a payment FROM a tenant for its
 * own subscription. Deliberately separate from `modules/finance` (a gym
 * collecting payments from its OWN members) — no shared code, different
 * money movement, reuses only the generic `razorpay-gateway.service.ts`
 * wrapper (which has no member-specific coupling).
 */
export class AdminTenantBillingService {
  private readonly db: TenantScopedPrisma;
  private readonly subscriptions: SubscriptionRepository;
  private readonly invoices: InvoiceService;

  constructor(private readonly tenantId: string) {
    this.db = getTenantScopedClient(tenantId);
    this.subscriptions = new SubscriptionRepository(this.db);
    this.invoices = new InvoiceService(this.db);
  }

  async payments(page: number, limit: number) {
    const skip = (page - 1) * limit;
    const { total, items } = await adminPaymentRepository.list({ tenantId: this.tenantId, skip, take: limit });
    // `proofUrl` is a private object-storage KEY, not a working URL (same
    // convention as Expense.receiptDataUrl) — re-signed to a fresh, short-
    // lived URL here at read time rather than ever stored/returned permanently.
    const withPresignedProof = await Promise.all(
      items.map(async (item) => ({ ...item, proofUrl: item.proofUrl ? await presignGetUrl(item.proofUrl) : item.proofUrl })),
    );
    return { items: withPresignedProof, page, limit, total, totalPages: Math.ceil(total / limit) };
  }

  async invoiceList(page: number, limit: number) {
    const skip = (page - 1) * limit;
    const { total, items } = await adminPaymentRepository.listInvoices({ tenantId: this.tenantId, skip, take: limit });
    return { items, page, limit, total, totalPages: Math.ceil(total / limit) };
  }

  /**
   * Creates (or reuses) a real Razorpay Payment Link for the tenant's
   * outstanding invoice. `Payment.invoiceId` is `@unique` — a second
   * `create()` against an invoice that already has a row would 500 on the
   * DB constraint, so an existing row is always reused/refreshed instead.
   */
  async createPaymentLink(input: { invoiceId?: string; planId?: string }, adminUserId: string, adminRole: string) {
    const metadata: Record<string, string> = {};
    let invoice: Awaited<ReturnType<typeof this.mustFindInvoice>>;

    if (input.planId) {
      // A plan CHANGE is always a fresh invoice for the new plan's price —
      // never reuses an existing open invoice, which would be for the old plan's amount.
      invoice = await this.generatePlanChangeInvoice(input.planId);
      metadata.targetPlanId = input.planId;
    } else {
      invoice = input.invoiceId ? await this.mustFindInvoice(input.invoiceId) : await this.findOrCreateOpenInvoice();
    }
    if (invoice.status === 'PAID') throw new ConflictError(ErrorCode.CONFLICT, 'This invoice is already paid.');
    if (invoice.status === 'VOID') throw new ConflictError(ErrorCode.CONFLICT, 'This invoice has been voided.');

    const owner = await adminTenantRepository.findOwner(this.tenantId);
    if (!owner) throw new NotFoundError('No owner account found for this tenant.');
    const tenant = await adminTenantRepository.findById(this.tenantId);
    if (!tenant) throw new NotFoundError('Tenant not found.');

    const existing = await this.db.payment.findUnique({ where: { invoiceId: invoice.id } });
    if (existing?.status === 'SUCCEEDED') throw new ConflictError(ErrorCode.CONFLICT, 'This invoice has already been paid.');

    let payment = existing;
    if (existing && existing.status === 'PENDING' && existing.gatewayReference) {
      const link = existing.gatewayReference.startsWith('plink_') ? await fetchPaymentLink(existing.gatewayReference) : null;
      if (link?.status === 'paid') {
        await this.applyWebhookOutcome(existing.id, 'paid', link.razorpayPaymentId ?? undefined);
        throw new ConflictError(ErrorCode.CONFLICT, 'This invoice has already been paid.');
      }
      // An expired or cancelled link can't be paid any more — fall through and create a fresh one instead of handing out a dead URL.
      if (link && link.status !== 'expired' && link.status !== 'cancelled') {
        await adminAuditLogRepository.record({
          adminUserId,
          actorRole: adminRole,
          action: 'admin.tenant_payment_link_created',
          entityType: 'Tenant',
          entityId: this.tenantId,
        });
        return { paymentId: existing.id, invoiceId: invoice.id, shortUrl: link.shortUrl, status: existing.status };
      }
    }

    const idempotencyKey = randomUUID();
    if (existing) {
      payment = await this.db.payment.update({
        where: { id: existing.id },
        data: { status: 'PENDING', failureReason: null, idempotencyKey, gatewayReference: null, provider: 'RAZORPAY', amount: invoice.total, currency: invoice.currency, metadata },
      });
    } else {
      payment = await this.db.payment.create({
        data: {
          tenantId: this.tenantId,
          subscriptionId: invoice.subscriptionId,
          invoiceId: invoice.id,
          provider: 'RAZORPAY',
          status: 'PENDING',
          amount: invoice.total,
          currency: invoice.currency,
          idempotencyKey,
          metadata,
        },
      });
    }

    let link;
    try {
      link = await createPaymentLink({
        amountInSmallestUnit: Math.round(Number(invoice.total) * 100),
        currency: invoice.currency,
        description: `${await getPlatformName()} invoice ${invoice.invoiceNumber}`,
        // Fresh per attempt: Razorpay refuses a reference it has seen before, which broke every second try for the same invoice.
        referenceId: idempotencyKey,
        customerName: owner.name,
        customerEmail: owner.email,
        customerContact: owner.phone ?? undefined,
        notifyEmail: true,
        // Razorpay only sends the channels it's actually told to — notify by
        // SMS too whenever the owner has a phone on file, so "send the
        // payment link on mobile and email" doesn't silently stay email-only.
        notifySms: Boolean(owner.phone),
        notes: { platformPaymentId: payment!.id, tenantId: this.tenantId },
      });
    } catch (err) {
      await this.db.payment.update({ where: { id: payment!.id }, data: { status: 'FAILED', failureReason: (err as Error).message } });
      throw err;
    }
    await this.db.payment.update({ where: { id: payment!.id }, data: { gatewayReference: link.id } });

    await adminAuditLogRepository.record({
      adminUserId,
      actorRole: adminRole,
      action: input.planId ? 'admin.tenant_plan_change_link_created' : 'admin.tenant_payment_link_created',
      entityType: 'Tenant',
      entityId: this.tenantId,
    });

    return { paymentId: payment!.id, invoiceId: invoice.id, shortUrl: link.shortUrl, status: 'PENDING' as const };
  }

  /** Single entry point for "Upgrade/Downgrade" from the Plan Detail page's subscriber list (and the Tenant Detail page's own "Change plan" button) — dispatches to a same-session admin override or a real Razorpay collection. */
  async changePlan(planId: string, mode: ChangePlanMode, adminUserId: string, adminRole: string, manual?: ManualPaymentInput) {
    if (mode === 'manual') {
      if (!manual) throw new AppError(ErrorCode.VALIDATION_ERROR, 'Payment mode and date are required to mark a plan paid manually.', 422);
      return this.changePlanManually(planId, manual, adminUserId, adminRole);
    }
    return this.createPaymentLink({ planId }, adminUserId, adminRole);
  }

  /**
   * Admin-asserted plan switch with no online gateway involved (e.g. the
   * gym paid via bank transfer/cash/cheque, or this is a comp/support
   * override) — mirrors `SubscriptionService.checkout()`'s exact success
   * tail (generates and immediately marks an invoice PAID), and — unlike
   * the original version of this method — also records a real `Payment`
   * row (`provider: MANUAL`) carrying the mode/date/amount/proof the admin
   * entered, so this reads exactly like a real payment (Payments tab,
   * amount, reference) rather than a paid invoice with no payment behind
   * it. `applyPlanChange` still fires the same `billing.subscription_activated`
   * event a real payment does, so the tenant gets the identical
   * subscription-activated + invoice emails either way.
   */
  private async changePlanManually(planId: string, manual: ManualPaymentInput, adminUserId: string, adminRole: string) {
    const invoice = await this.generatePlanChangeInvoice(planId);
    await this.invoices.markPaid(invoice.id);

    const proofUrl = manual.proofDataUrl
      ? await uploadDataUrl(manual.proofDataUrl, { keyPrefix: 'payment-proofs', visibility: 'private' })
      : null;

    await this.db.payment.create({
      data: {
        tenantId: this.tenantId,
        subscriptionId: invoice.subscriptionId,
        invoiceId: invoice.id,
        provider: 'MANUAL',
        status: 'SUCCEEDED',
        amount: manual.amount ?? invoice.total,
        currency: invoice.currency,
        idempotencyKey: randomUUID(),
        paymentMode: manual.paymentMode,
        paidAt: new Date(manual.paymentDate),
        proofUrl,
        metadata: manual.notes ? { notes: manual.notes } : {},
      },
    });

    await this.applyPlanChange(planId, invoice, `Marked paid manually by admin — ${manual.paymentMode}${manual.notes ? ` (${manual.notes})` : ''}`);

    await adminAuditLogRepository.record({
      adminUserId,
      actorRole: adminRole,
      action: 'admin.tenant_plan_changed_manual',
      entityType: 'Tenant',
      entityId: this.tenantId,
      after: { planId, paymentMode: manual.paymentMode, paymentDate: manual.paymentDate },
    });

    return this.subscriptions.findCurrent(this.tenantId);
  }

  /** No public webhook URL in local dev — same manual-poll integration seam Member Payments uses. */
  async verifyPaymentStatus(paymentId: string, adminUserId: string, adminRole: string) {
    const payment = await this.mustFindPayment(paymentId);
    if (payment.status !== 'PENDING' || !payment.gatewayReference) {
      return { status: payment.status };
    }

    const link = await fetchPaymentLink(payment.gatewayReference);

    if (link.status === 'paid') {
      const updated = await this.db.payment.update({
        where: { id: paymentId },
        data: { status: 'SUCCEEDED', gatewayReference: link.razorpayPaymentId ?? payment.gatewayReference },
      });
      if (payment.invoiceId) await this.invoices.markPaid(payment.invoiceId);
      await this.reactivateAfterPayment(updated);
      await adminAuditLogRepository.record({ adminUserId, actorRole: adminRole, action: 'admin.tenant_payment_link_paid', entityType: 'Tenant', entityId: this.tenantId });
      return { status: 'SUCCEEDED' as const };
    }

    if (link.status === 'expired' || link.status === 'cancelled') {
      await this.db.payment.update({ where: { id: paymentId }, data: { status: 'FAILED', failureReason: `Razorpay link ${link.status}` } });
      eventBus.emitEvent('billing.payment_failed', { tenantId: this.tenantId, paymentId });
      await adminAuditLogRepository.record({ adminUserId, actorRole: adminRole, action: 'admin.tenant_payment_link_failed', entityType: 'Tenant', entityId: this.tenantId });
      return { status: 'FAILED' as const };
    }

    return { status: 'PENDING' as const };
  }

  /**
   * Real-time counterpart to `verifyPaymentStatus`'s manual poll — called
   * by the Razorpay webhook (`razorpay-webhook.controller.ts`) once its
   * signature is verified, so a payment link resolves the moment Razorpay
   * reports it instead of waiting for staff to click "Check status". No
   * admin actor exists here (Razorpay calls this directly, not staff), so
   * unlike the poll path there's no admin-audit-log entry — the webhook's
   * own verified signature is the trust boundary, not staff intent.
   */
  async applyWebhookOutcome(paymentId: string, outcome: 'paid' | 'failed', razorpayPaymentId?: string): Promise<void> {
    const payment = await this.db.payment.findFirst({ where: { id: paymentId, tenantId: this.tenantId } });
    if (!payment || payment.status !== 'PENDING') return; // already resolved, or a retried/duplicate webhook delivery — idempotent no-op

    if (outcome === 'paid') {
      const updated = await this.db.payment.update({
        where: { id: paymentId },
        data: { status: 'SUCCEEDED', gatewayReference: razorpayPaymentId ?? payment.gatewayReference },
      });
      if (payment.invoiceId) await this.invoices.markPaid(payment.invoiceId);
      await this.reactivateAfterPayment(updated);
    } else {
      await this.db.payment.update({
        where: { id: paymentId },
        data: { status: 'FAILED', failureReason: 'Razorpay webhook reported the payment link expired/cancelled.' },
      });
      eventBus.emitEvent('billing.payment_failed', { tenantId: this.tenantId, paymentId });
    }
  }

  /** Staff-triggered resend of Razorpay's own notification — doesn't cancel/recreate the link. */
  async resendNotification(paymentId: string, medium: 'email' | 'sms', adminUserId: string, adminRole: string) {
    const payment = await this.mustFindPayment(paymentId);
    if (payment.status !== 'PENDING' || !payment.gatewayReference) {
      throw new ConflictError(ErrorCode.CONFLICT, 'This payment has no active payment link to resend.');
    }
    await notifyPaymentLink(payment.gatewayReference, medium);
    await adminAuditLogRepository.record({ adminUserId, actorRole: adminRole, action: `admin.tenant_payment_link_resent_${medium}`, entityType: 'Tenant', entityId: this.tenantId });
  }

  async downloadInvoicePdf(invoiceId: string): Promise<Buffer> {
    const tenant = await adminTenantRepository.findById(this.tenantId);
    if (!tenant) throw new NotFoundError('Tenant not found.');
    return this.invoices.renderPdf(this.tenantId, invoiceId, tenant.name);
  }

  async emailInvoice(invoiceId: string, adminUserId: string, adminRole: string, overrideEmail?: string) {
    const invoice = await this.mustFindInvoice(invoiceId);
    const tenant = await adminTenantRepository.findById(this.tenantId);
    if (!tenant) throw new NotFoundError('Tenant not found.');
    const owner = await adminTenantRepository.findOwner(this.tenantId);
    const to = overrideEmail ?? owner?.email;
    if (!to) throw new ValidationError('This tenant has no owner email on file — provide one explicitly.');

    const totalFormatted = new Intl.NumberFormat('en-IN', { style: 'currency', currency: invoice.currency }).format(Number(invoice.total));
    const downloadUrl = portalPath(tenant.slug, `/billing/invoices/${invoice.id}`);
    const template = invoiceEmail({ tenantName: tenant.name }, owner?.name ?? 'there', invoice.invoiceNumber, totalFormatted, downloadUrl);
    const gate = await sendGatedEmail(this.tenantId, { to, subject: template.subject, html: template.html });
    if (!gate.allowed) throw new ValidationError(CHANNEL_GATE_DENIAL_MESSAGE[gate.reason!]);

    await adminAuditLogRepository.record({ adminUserId, actorRole: adminRole, action: 'admin.tenant_invoice_emailed', entityType: 'Tenant', entityId: this.tenantId });
  }

  // ── internals ───────────────────────────────────────────────────────────

  private async mustFindPayment(paymentId: string) {
    const payment = await this.db.payment.findFirst({ where: { id: paymentId, tenantId: this.tenantId } });
    if (!payment) throw new NotFoundError('Payment not found.');
    return payment;
  }

  private async mustFindInvoice(invoiceId: string) {
    const invoice = await this.db.invoice.findFirst({ where: { id: invoiceId, tenantId: this.tenantId } });
    if (!invoice) throw new NotFoundError('Invoice not found.');
    return invoice;
  }

  /** Renewal-lifecycle jobs can move a subscription to PAST_DUE/GRACE/SUSPENDED without generating a new Invoice when there's no saved payment method — auto-generate one against the current plan/cycle so "Send Payment Link" always has something to charge. */
  private async findOrCreateOpenInvoice() {
    const open = await this.db.invoice.findFirst({ where: { tenantId: this.tenantId, status: 'OPEN' }, orderBy: { createdAt: 'desc' } });
    if (open) return open;

    const subscription = await this.subscriptions.findCurrent(this.tenantId);
    if (!subscription) throw new AppError(ErrorCode.VALIDATION_ERROR, 'This tenant has no subscription to bill.', 422);

    const amount = subscription.billingCycle === 'YEARLY' ? Number(subscription.plan.priceYearly) : Number(subscription.plan.priceMonthly);
    return this.invoices.generate({
      tenantId: this.tenantId,
      subscriptionId: subscription.id,
      couponId: null,
      lineItems: [{ description: `${subscription.plan.name} plan (${subscription.billingCycle})`, quantity: 1, unitPrice: amount, amount }],
      taxAmount: 0,
      discountAmount: 0,
      currency: subscription.plan.currency,
    });
  }

  /** Same shape as `findOrCreateOpenInvoice`, but always a FRESH invoice for the target plan's price — never reuses an existing open invoice, which would be for the old plan's amount. */
  private async generatePlanChangeInvoice(planId: string) {
    const targetPlan = await adminPlanRepository.findById(planId);
    if (!targetPlan) throw new NotFoundError('Plan not found.');
    if (!targetPlan.isActive) throw new AppError(ErrorCode.VALIDATION_ERROR, 'This plan is disabled and cannot be assigned.', 422);

    const current = await this.subscriptions.findCurrent(this.tenantId);
    const billingCycle = current?.billingCycle ?? 'MONTHLY';
    const amount = billingCycle === 'YEARLY' ? Number(targetPlan.priceYearly) : Number(targetPlan.priceMonthly);

    return this.invoices.generate({
      tenantId: this.tenantId,
      subscriptionId: current?.id ?? null,
      couponId: null,
      lineItems: [{ description: `${targetPlan.name} plan (${billingCycle})`, quantity: 1, unitPrice: amount, amount }],
      taxAmount: 0,
      discountAmount: 0,
      currency: targetPlan.currency,
    });
  }

  /**
   * The actual plan switch + activation — mirrors `SubscriptionService.checkout()`'s
   * exact success tail (period roll, status, tenant mirror, history, event),
   * generalized to also handle a tenant with NO subscription yet ("assign a
   * fresh plan") via the same `current ? update : create` branch `checkout()`
   * uses. Shared by the manual-override path and the paid-payment-link path —
   * a plain renewal is just this same call with `planId === current.planId`.
   */
  private async applyPlanChange(planId: string, invoice: { id: string; invoiceNumber: string; total: unknown; currency: string }, note: string) {
    const targetPlan = await adminPlanRepository.findById(planId);
    if (!targetPlan) throw new NotFoundError('Plan not found.');

    const current = await this.subscriptions.findCurrent(this.tenantId);
    const now = new Date();
    const billingCycle = current?.billingCycle ?? 'MONTHLY';
    const currentPeriodEnd = addBillingPeriod(now, billingCycle);

    const action: SubscriptionHistoryAction = !current
      ? 'CREATED'
      : targetPlan.id === current.planId
        ? 'RENEWED'
        : targetPlan.sortOrder > current.plan.sortOrder
          ? 'UPGRADED'
          : 'DOWNGRADED';

    const subscription = current
      ? await this.subscriptions.update(current.id, {
          planId: targetPlan.id,
          status: 'ACTIVE',
          billingCycle,
          currentPeriodStart: now,
          currentPeriodEnd,
          cancelAtPeriodEnd: false,
          graceEndsAt: null,
          suspendedAt: null,
          cancelledAt: null,
          cancelReason: null,
        })
      : await this.db.subscription.create({
          data: { tenantId: this.tenantId, planId: targetPlan.id, status: 'ACTIVE', billingCycle, currentPeriodStart: now, currentPeriodEnd },
        });

    await this.subscriptions.recordHistory({
      tenantId: this.tenantId,
      subscriptionId: subscription.id,
      fromPlanId: current?.planId ?? null,
      toPlanId: targetPlan.id,
      fromStatus: current?.status ?? null,
      toStatus: 'ACTIVE',
      action,
      note,
    });

    // Tenant.status/subscriptionExpiresAt/suspendedAt is the fast-path cache
    // tenantMiddleware gates every request on — must stay in lockstep.
    await this.db.tenant.update({ where: { id: this.tenantId }, data: { status: 'ACTIVE', subscriptionExpiresAt: null, suspendedAt: null } });

    // A plan change is meaningless without this: TenantLimit is otherwise
    // only ever written once, at provisioning (see
    // tenant-provisioning.service.ts) — nothing else in the codebase ever
    // updates it, so an upgrade/downgrade previously had zero effect on the
    // tenant's actual enforced caps. Mirrors provisioning's own logic
    // (update in place instead of create, since the row already exists).
    // Super-admin limit overrides / module toggles (Tenant control center) SURVIVE plan changes: plan values are
    // written, then overrides re-applied on top; modules flagged `adminOverride` are left untouched.
    const limitRow = await this.db.tenantLimit.findUnique({ where: { tenantId: this.tenantId } });
    const limits = applyOverridesToPlan(
      {
        maxBranches: targetPlan.maxBranches,
        maxManagers: targetPlan.maxManagers,
        maxTrainers: targetPlan.maxTrainers,
        maxReceptionists: targetPlan.maxReceptionists,
        maxStaff: targetPlan.maxStaff,
        maxMembers: targetPlan.maxMembers,
        maxStorageMb: targetPlan.maxStorageMb,
      },
      parseOverrides(limitRow?.overrides),
    );
    await this.db.tenantLimit.update({ where: { tenantId: this.tenantId }, data: limits });

    // Same gap for feature-gated module visibility (`TenantModule.enabled`,
    // read by tenantService as `ResolvedTenant.featureFlags`) — upsert
    // rather than update since a target plan could reference a feature key
    // that predates this tenant's TenantModule rows.
    const forcedModules = new Set(
      (await this.db.tenantModule.findMany({ where: { tenantId: this.tenantId, adminOverride: true }, select: { key: true } })).map((m) => m.key),
    );
    for (const feature of targetPlan.features) {
      if (forcedModules.has(feature.key)) continue;
      // eslint-disable-next-line no-await-in-loop -- plan feature lists are small (~25 rows) and this only runs on the rare admin plan-change action, not a request-path hot loop
      await this.db.tenantModule.upsert({
        where: { tenantId_key: { tenantId: this.tenantId, key: feature.key } },
        create: { tenantId: this.tenantId, key: feature.key, enabled: feature.included },
        update: { enabled: feature.included },
      });
    }

    const owner = await adminTenantRepository.findOwner(this.tenantId);
    const tenant = await adminTenantRepository.findById(this.tenantId);
    // Both of the writes above (and the Tenant.status write before them) feed
    // the same 5-minute cache-aside ResolvedTenant read every request goes
    // through — without this, a plan change silently doesn't take effect
    // until that cache expires (confirmed live: limits/featureFlags stayed
    // on the old plan's values immediately after a downgrade).
    if (tenant) await tenantService.invalidateCache(tenant.slug, this.tenantId);
    if (owner && tenant) {
      eventBus.emitEvent('billing.subscription_activated', {
        tenantId: this.tenantId,
        tenantName: tenant.name,
        email: owner.email,
        planName: targetPlan.name,
        action,
        invoiceNumber: invoice.invoiceNumber,
        invoiceId: invoice.id,
        total: Number(invoice.total),
        currency: invoice.currency,
      });
    }

    return subscription;
  }

  /** Mirrors `SubscriptionService.checkout()`'s success tail for a paid Razorpay link — a plain renewal (no plan change requested) is just `applyPlanChange` targeting the tenant's own current plan. */
  private async reactivateAfterPayment(payment: { invoiceId: string | null; metadata: unknown }): Promise<void> {
    if (!payment.invoiceId) return;
    const invoice = await this.db.invoice.findUnique({ where: { id: payment.invoiceId } });
    if (!invoice) return;

    const targetPlanId = (payment.metadata as Record<string, unknown> | null)?.targetPlanId as string | undefined;
    const current = await this.subscriptions.findCurrent(this.tenantId);
    const planId = targetPlanId ?? current?.planId;
    if (!planId) return;

    await this.applyPlanChange(planId, invoice, 'Paid via admin-generated Razorpay payment link');
  }
}
