import { createHmac, timingSafeEqual } from 'node:crypto';

/** Meta's webhook verification handshake: echo `hub.challenge` only for `hub.mode=subscribe` + a matching verify token. */
export function verifyWebhookChallenge(query: Record<string, unknown>, expectedToken: string | null): string | null {
  const mode = query['hub.mode'];
  const token = query['hub.verify_token'];
  const challenge = query['hub.challenge'];
  if (mode !== 'subscribe' || typeof token !== 'string' || typeof challenge !== 'string' || !expectedToken) return null;
  const a = Buffer.from(token);
  const b = Buffer.from(expectedToken);
  return a.length === b.length && timingSafeEqual(a, b) ? challenge : null;
}

/** `X-Hub-Signature-256: sha256=<hex HMAC-SHA256 of the RAW body keyed with the App Secret>`, compared in constant time. */
export function verifyWebhookSignature(rawBody: Buffer, header: string | undefined, appSecret: string | null): boolean {
  if (!appSecret || !header || !header.startsWith('sha256=')) return false;
  const expected = createHmac('sha256', appSecret).update(rawBody).digest('hex');
  const given = header.slice('sha256='.length).trim().toLowerCase();
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export type MetaMessageStatus = 'sent' | 'delivered' | 'read' | 'failed';

export interface MetaStatusUpdate {
  wamid: string;
  status: MetaMessageStatus;
  at: Date;
  /** The tenant id we stamped on the send (`biz_opaque_callback_data`), when present. */
  tenantId: string | null;
  errorCode?: number;
  errorTitle?: string;
}

const KNOWN: ReadonlySet<string> = new Set(['sent', 'delivered', 'read', 'failed']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface RawStatus {
  id?: unknown;
  status?: unknown;
  timestamp?: unknown;
  biz_opaque_callback_data?: unknown;
  errors?: Array<{ code?: unknown; title?: unknown; message?: unknown; error_data?: { details?: unknown } }>;
}

/** Pulls every message status out of a `whatsapp_business_account` webhook body; anything else (inbound messages, unknown fields/statuses) is ignored. */
export function extractStatusUpdates(body: unknown): MetaStatusUpdate[] {
  const out: MetaStatusUpdate[] = [];
  if (!body || typeof body !== 'object') return out;
  const entries = (body as { entry?: unknown }).entry;
  if (!Array.isArray(entries)) return out;
  for (const entry of entries) {
    const changes = (entry as { changes?: unknown } | null)?.changes;
    if (!Array.isArray(changes)) continue;
    for (const change of changes) {
      const c = change as { field?: unknown; value?: { statuses?: unknown } } | null;
      if (c?.field !== 'messages' || !Array.isArray(c.value?.statuses)) continue;
      for (const s of c.value.statuses as RawStatus[]) {
        if (typeof s?.id !== 'string' || typeof s.status !== 'string' || !KNOWN.has(s.status)) continue;
        const ts = Number(s.timestamp);
        const err = Array.isArray(s.errors) ? s.errors[0] : undefined;
        const tenant = typeof s.biz_opaque_callback_data === 'string' && UUID.test(s.biz_opaque_callback_data) ? s.biz_opaque_callback_data : null;
        out.push({
          wamid: s.id,
          status: s.status as MetaMessageStatus,
          at: Number.isFinite(ts) && ts > 0 ? new Date(ts * 1000) : new Date(),
          tenantId: tenant,
          errorCode: typeof err?.code === 'number' ? err.code : undefined,
          errorTitle: typeof err?.title === 'string' ? err.title : typeof err?.message === 'string' ? err.message : undefined,
        });
      }
    }
  }
  return out;
}

const RANK: Record<string, number> = { sent: 1, delivered: 2, read: 3 };

/**
 * Pure: the delivery-log update for one incoming status, or null when it would move the row backwards
 * (webhooks can arrive out of order — `read` before `delivered`). `failed` flips the row to FAILED unless the message
 * was already delivered/read.
 */
export function nextDeliveryState(
  current: { status: string; providerStatus: string | null },
  incoming: Pick<MetaStatusUpdate, 'status' | 'at' | 'errorCode' | 'errorTitle'>,
): { status?: 'FAILED'; providerStatus: MetaMessageStatus; providerStatusAt: Date; errorMessage?: string } | null {
  const currentRank = RANK[current.providerStatus ?? ''] ?? 0;
  if (incoming.status === 'failed') {
    if (currentRank >= 2 || current.providerStatus === 'failed') return null;
    const label = incoming.errorTitle ?? 'Message failed';
    return {
      status: 'FAILED',
      providerStatus: 'failed',
      providerStatusAt: incoming.at,
      errorMessage: `Meta WhatsApp error${incoming.errorCode !== undefined ? ` ${incoming.errorCode}` : ''}: ${label}`.slice(0, 500),
    };
  }
  if (current.providerStatus === 'failed') return null;
  if ((RANK[incoming.status] ?? 0) <= currentRank) return null;
  return { providerStatus: incoming.status, providerStatusAt: incoming.at };
}
