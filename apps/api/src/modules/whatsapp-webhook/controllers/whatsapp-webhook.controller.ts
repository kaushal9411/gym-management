import type { Request, Response } from 'express';

import { AppError } from '../../../core/errors/app-error';
import { ErrorCode } from '../../../core/errors/error-codes';
import { sendSuccess } from '../../../core/http/response';
import { logger } from '../../../core/logging/logger';
import { loadWhatsAppConfig } from '../../admin-notification-settings/services/whatsapp-config.service';
import { applyWhatsAppStatusUpdates } from '../services/whatsapp-status.service';
import { extractStatusUpdates, verifyWebhookChallenge, verifyWebhookSignature } from '../utils/whatsapp-webhook.util';

/**
 * Meta WhatsApp Cloud API webhook (platform plane, no auth — trust comes from the verify token / App Secret signature).
 * Configure in the Meta App dashboard → WhatsApp → Configuration: Callback URL `<API_PUBLIC_URL>/api/v1/webhook/whatsapp`,
 * Verify token = the one shown in Super Admin → Settings → Notification Providers, and subscribe to the `messages` field.
 */
export class WhatsAppWebhookController {
  /** Verification handshake: Meta expects the raw `hub.challenge` echoed as plain text. */
  async verify(req: Request, res: Response): Promise<void> {
    const config = await loadWhatsAppConfig();
    const challenge = verifyWebhookChallenge(req.query as Record<string, unknown>, config.verifyToken);
    if (challenge === null) {
      throw new AppError(ErrorCode.FORBIDDEN, 'Webhook verification failed.', 403);
    }
    res.status(200).type('text/plain').send(challenge);
  }

  /** Status notifications (sent / delivered / read / failed). Always 200 for a valid signature, even for events we ignore. */
  async receive(req: Request, res: Response): Promise<void> {
    const config = await loadWhatsAppConfig();
    const raw = req.rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}));
    const signature = req.headers['x-hub-signature-256'] as string | undefined;
    if (!verifyWebhookSignature(raw, signature, config.appSecret)) {
      if (!config.appSecret) logger.warn('WhatsApp webhook received but no App Secret is configured — rejecting.');
      throw new AppError(ErrorCode.UNAUTHENTICATED, 'Invalid webhook signature.', 401);
    }
    const updates = extractStatusUpdates(req.body);
    const applied = updates.length ? await applyWhatsAppStatusUpdates(updates) : 0;
    sendSuccess(res, { received: true, statuses: updates.length, applied });
  }
}

export const whatsappWebhookController = new WhatsAppWebhookController();
