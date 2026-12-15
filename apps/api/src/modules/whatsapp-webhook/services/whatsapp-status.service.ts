import { logger } from '../../../core/logging/logger';
import { prisma } from '../../../infrastructure/database/prisma';
import { getTenantScopedClient } from '../../../infrastructure/database/tenant-scoped-client';
import { nextDeliveryState, type MetaStatusUpdate } from '../utils/whatsapp-webhook.util';

/**
 * Applies Meta status webhooks to the tenant's Message Log row (`notification_delivery_logs`, matched by the stored
 * `wamid` in `provider_ref`). The tenant comes from `biz_opaque_callback_data` (stamped on every send), so the lookup and
 * update run through the RLS-scoped client. Only a status without it (e.g. a message sent before this existed) falls
 * back to a cross-tenant raw-`prisma` lookup — same documented dev-superuser-bypasses-RLS caveat as the Razorpay webhook's
 * cross-tenant payment lookup; the update itself is still tenant-scoped.
 */
export async function applyWhatsAppStatusUpdates(updates: MetaStatusUpdate[]): Promise<number> {
  let applied = 0;
  for (const update of updates) {
    try {
      // eslint-disable-next-line no-await-in-loop -- a webhook carries a handful of statuses; sequential keeps per-row ordering
      if (await applyOne(update)) applied += 1;
    } catch (error) {
      logger.error('WhatsApp status update failed', { error: error instanceof Error ? error.message : String(error) });
    }
  }
  return applied;
}

async function applyOne(update: MetaStatusUpdate): Promise<boolean> {
  const select = { id: true, tenantId: true, status: true, providerStatus: true } as const;
  let row: { id: string; tenantId: string; status: string; providerStatus: string | null } | null = null;
  if (update.tenantId) {
    row = await getTenantScopedClient(update.tenantId).notificationDeliveryLog.findFirst({
      where: { tenantId: update.tenantId, channel: 'WHATSAPP', providerRef: update.wamid },
      select,
    });
  } else {
    row = await prisma.notificationDeliveryLog.findFirst({ where: { channel: 'WHATSAPP', providerRef: update.wamid }, select });
  }
  if (!row) return false; // not ours (or the log row was pruned) — ignore

  const next = nextDeliveryState(row, update);
  if (!next) return false;
  await getTenantScopedClient(row.tenantId).notificationDeliveryLog.update({ where: { id: row.id }, data: next });
  return true;
}
