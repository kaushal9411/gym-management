import { Router } from 'express';

import { createRateLimiter } from '../../../core/middleware/rate-limiter';
import { whatsappWebhookController } from '../controllers/whatsapp-webhook.controller';

export const whatsappWebhookRouter: Router = Router();

const asyncHandler =
  <T extends (req: never, res: never) => Promise<void>>(fn: T) =>
  (req: Parameters<T>[0], res: Parameters<T>[1], next: (err?: unknown) => void) => {
    Promise.resolve(fn(req, res)).catch(next);
  };

// Like the other gateway webhooks, POST is exempt from the global API limiter (Meta retries in bursts; every call is
// signature-checked). The verification GET is only ever called when the admin saves the callback URL in Meta, so it
// gets a small per-IP limiter against verify-token guessing.
const verifyLimiter = () => createRateLimiter({ windowMs: 60_000, max: 30, prefix: 'wa-webhook-verify', keyGenerator: (req) => `ip:${req.ip}` });

/**
 * @openapi
 * /webhook/whatsapp:
 *   get:
 *     tags: [Webhook]
 *     summary: Meta WhatsApp webhook verification (echoes hub.challenge when hub.verify_token matches)
 *     parameters:
 *       - { in: query, name: hub.mode, schema: { type: string } }
 *       - { in: query, name: hub.verify_token, schema: { type: string } }
 *       - { in: query, name: hub.challenge, schema: { type: string } }
 *     responses:
 *       200: { description: The hub.challenge value as text/plain }
 *       403: { description: Verification failed }
 *   post:
 *     tags: [Webhook]
 *     summary: Meta WhatsApp status webhook (sent/delivered/read/failed) - verified by X-Hub-Signature-256
 *     parameters:
 *       - in: header
 *         name: X-Hub-Signature-256
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200: { description: "{ received: true, statuses, applied }" }
 *       401: { description: Invalid signature }
 */
whatsappWebhookRouter.get('/', verifyLimiter(), asyncHandler(whatsappWebhookController.verify.bind(whatsappWebhookController)));
whatsappWebhookRouter.post('/', asyncHandler(whatsappWebhookController.receive.bind(whatsappWebhookController)));
