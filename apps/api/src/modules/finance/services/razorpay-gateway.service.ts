import { createHmac, timingSafeEqual } from 'node:crypto';

import Razorpay from 'razorpay';

import { AppError } from '../../../core/errors/app-error';
import { ErrorCode } from '../../../core/errors/error-codes';
import { getRazorpayConfig } from '../../admin-payment-gateways/services/razorpay-config.service';

/**
 * Real Razorpay integration for Member Payments' online-payment flow
 * (Finance module) — staff generate a Payment Link and send it to the
 * member; the member pays on Razorpay's own hosted page. Staff never see or
 * handle card details. Deliberately separate from the platform Billing
 * module's `PaymentGatewayPort` (Prompt 8), which is a sandboxed
 * Stripe/Razorpay/PayPal abstraction for FitCloud charging TENANTS for their
 * own subscription — different money movement, different credentials, no
 * shared code.
 */
let client: { cacheKey: string; instance: Razorpay } | null = null;

/** Rebuilt whenever the resolved key changes (super admin saved new credentials), reused otherwise. */
async function getClient(): Promise<Razorpay> {
  const config = await getRazorpayConfig();
  if (!config.keyId || !config.keySecret) {
    throw new AppError(ErrorCode.VALIDATION_ERROR, 'Online payments are not configured for this environment.', 503);
  }
  const cacheKey = `${config.keyId}:${config.keySecret}`;
  if (client?.cacheKey !== cacheKey) {
    const instance = new Razorpay({ key_id: config.keyId, key_secret: config.keySecret });
    // The SDK sets no timeout of its own — without one a hung connection would leave staff staring at a spinner.
    const http = (instance as unknown as { api?: { rq?: { defaults?: { timeout?: number } } } }).api?.rq;
    if (http?.defaults) http.defaults.timeout = 15_000;
    client = { cacheKey, instance };
  }
  return client.instance;
}

/** Razorpay's SDK rejects with a plain `{ statusCode, error: { description } }`; a network failure surfaces as any other Error. */
interface RazorpayFailure {
  statusCode?: number;
  error?: { description?: string };
}

const RETRY_DELAYS_MS = [600, 1500, 3500];

/** Turns a raw gateway failure into a message staff can act on — these used to reach the screen as "Something went wrong". */
export function toGatewayError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  const { statusCode, error } = (err ?? {}) as RazorpayFailure;
  const description = typeof error?.description === 'string' ? error.description.trim() : '';
  const details = { gatewayStatus: statusCode ?? null, gatewayDescription: description || null };
  if (statusCode === 401) {
    return new AppError(ErrorCode.PAYMENT_FAILED, 'Online payments are not set up correctly. Please contact support.', 503, details);
  }
  if (statusCode === 429) {
    return new AppError(ErrorCode.PAYMENT_FAILED, 'The payment service is busy right now. Please try again in a minute.', 503, details);
  }
  if (statusCode && statusCode >= 400 && statusCode < 500) {
    if (/contact|phone|mobile/i.test(description)) {
      return new AppError(ErrorCode.PAYMENT_FAILED, 'Razorpay did not accept this mobile number. Check the mobile number and try again.', 422, details);
    }
    if (/email/i.test(description)) {
      return new AppError(ErrorCode.PAYMENT_FAILED, 'Razorpay did not accept this email address. Check the email and try again.', 422, details);
    }
    return new AppError(ErrorCode.PAYMENT_FAILED, description ? `Razorpay could not do this: ${description}` : 'Razorpay could not do this. Please try again.', 422, details);
  }
  return new AppError(ErrorCode.PAYMENT_FAILED, 'Could not reach the payment service. Please try again.', 502, details);
}

/**
 * Runs one gateway call: waits and retries when Razorpay answers 429 ("Too many requests" — nothing was processed, so
 * repeating is always safe). Other failures are retried only for reads; a create is never blindly repeated.
 */
async function callGateway<T>(fn: (razorpay: Razorpay) => Promise<T>, options: { read?: boolean } = {}): Promise<T> {
  const razorpay = await getClient();
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await fn(razorpay);
    } catch (err) {
      const status = (err as RazorpayFailure | undefined)?.statusCode;
      const retryable = status === 429 || (options.read === true && (status === undefined || status >= 500));
      const delay = RETRY_DELAYS_MS[attempt];
      if (!retryable || delay === undefined) throw toGatewayError(err);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

/** Razorpay rejects contacts with spaces, dashes or brackets. */
const cleanContact = (contact: string | undefined) => contact?.replace(/[\s()-]/g, '') || undefined;

export interface RazorpayPaymentLink {
  id: string;
  shortUrl: string;
  status: 'created' | 'partially_paid' | 'expired' | 'cancelled' | 'paid';
}

export interface RazorpayPaymentLinkStatus extends RazorpayPaymentLink {
  razorpayPaymentId: string | null;
}

/** Amount must be in the currency's smallest unit (paise for INR, cents for USD) — Razorpay's own convention. */
export async function createPaymentLink(params: {
  amountInSmallestUnit: number;
  currency: string;
  description: string;
  /** Must be unique across the whole Razorpay account, which every gym shares — pass a UUID, never a per-gym number like PAY-0001. */
  referenceId: string;
  customerName: string;
  customerEmail?: string;
  customerContact?: string;
  /** Staff's explicit choice at generation time — Razorpay only auto-sends a channel it's told to, regardless of whether the contact detail is on file. */
  notifyEmail: boolean;
  notifySms: boolean;
  notes?: Record<string, string>;
}): Promise<RazorpayPaymentLink> {
  const link = await callGateway((razorpay) =>
    razorpay.paymentLink.create({
      amount: params.amountInSmallestUnit,
      currency: params.currency,
      description: params.description,
      reference_id: params.referenceId,
      customer: {
        name: params.customerName,
        email: params.customerEmail,
        contact: cleanContact(params.customerContact),
      },
      notify: { email: params.notifyEmail, sms: params.notifySms },
      notes: params.notes,
    }),
  );
  return { id: link.id, shortUrl: link.short_url, status: link.status };
}

/** Manually (re)sends the Payment Link notification — Razorpay's own `notifyBy`, for staff to resend after generation without cancelling/recreating the link. */
export async function notifyPaymentLink(paymentLinkId: string, medium: 'email' | 'sms'): Promise<void> {
  await callGateway((razorpay) => razorpay.paymentLink.notifyBy(paymentLinkId, medium));
}

/** Kills a link so it can no longer be paid. Razorpay refuses when it is already paid, expired or cancelled. */
export async function cancelPaymentLink(paymentLinkId: string): Promise<void> {
  await callGateway((razorpay) => razorpay.paymentLink.cancel(paymentLinkId));
}

/**
 * Polled by `MemberPaymentService#verifyStatus` when staff click "Check
 * status" — there's no public webhook URL in local dev, so a manual poll
 * against Razorpay's own record of the Payment Link is the integration seam
 * instead of a webhook.
 */
export async function fetchPaymentLink(paymentLinkId: string): Promise<RazorpayPaymentLinkStatus> {
  const link = await callGateway((razorpay) => razorpay.paymentLink.fetch(paymentLinkId), { read: true });
  return {
    id: link.id,
    shortUrl: link.short_url,
    status: link.status,
    razorpayPaymentId: link.payments?.payment_id ?? null,
  };
}

export interface RazorpayOrder {
  id: string;
  amount: number;
  currency: string;
}

/**
 * Creates a Razorpay Order for the client-side Checkout modal
 * (`checkout.js`, opened in-page as a popup — not a hosted redirect page
 * like the Payment Link flow above). Used by the tenant self-service plan
 * upgrade/downgrade flow. Amount must be in the currency's smallest unit.
 */
export async function createOrder(params: {
  amountInSmallestUnit: number;
  currency: string;
  receipt: string;
  notes?: Record<string, string>;
}): Promise<RazorpayOrder> {
  const order = await callGateway((razorpay) =>
    razorpay.orders.create({
      amount: params.amountInSmallestUnit,
      currency: params.currency,
      receipt: params.receipt,
      notes: params.notes,
    }),
  );
  return { id: order.id, amount: Number(order.amount), currency: order.currency };
}

export async function fetchOrder(orderId: string): Promise<RazorpayOrder & { status: 'created' | 'attempted' | 'paid' }> {
  const order = await callGateway((razorpay) => razorpay.orders.fetch(orderId), { read: true });
  return { id: order.id, amount: Number(order.amount), currency: order.currency, status: order.status };
}

/**
 * Verifies the Checkout modal's success callback genuinely came from
 * Razorpay — HMAC-SHA256 of `orderId|paymentId` keyed with the account
 * secret, per Razorpay's documented Checkout verification scheme. Pure
 * local computation, no API call — unlike polling a Payment Link's status,
 * this can't be affected by upstream API flakiness.
 */
export async function verifyOrderPaymentSignature(params: { orderId: string; paymentId: string; signature: string }): Promise<boolean> {
  const { keySecret } = await getRazorpayConfig();
  if (!keySecret) return false;
  const expected = createHmac('sha256', keySecret)
    .update(`${params.orderId}|${params.paymentId}`)
    .digest('hex');
  return expected === params.signature;
}

/**
 * Verifies a Razorpay webhook delivery — HMAC-SHA256 of the exact raw
 * request body, keyed with the webhook secret configured alongside the
 * webhook URL in the Razorpay Dashboard (distinct from `keySecret`, which
 * only signs Checkout success callbacks). Needs the unparsed bytes Razorpay
 * actually signed, not `JSON.stringify(req.body)` — a re-serialized object
 * can differ in key order/whitespace and would silently fail verification
 * against a real delivery (see `app.ts`'s `express.json({ verify })`, which
 * captures `req.rawBody` for exactly this).
 */
export async function verifyWebhookSignature(rawBody: string | Buffer, signature: string | undefined): Promise<boolean> {
  const { webhookSecret } = await getRazorpayConfig();
  if (!signature || !webhookSecret) return false;
  const expected = createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
  const expectedBuf = Buffer.from(expected, 'hex');
  const signatureBuf = Buffer.from(signature, 'hex');
  if (expectedBuf.length !== signatureBuf.length) return false;
  return timingSafeEqual(expectedBuf, signatureBuf);
}
