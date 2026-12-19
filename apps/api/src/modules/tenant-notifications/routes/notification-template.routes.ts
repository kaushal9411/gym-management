import { Router } from 'express';

import { validate } from '../../../core/middleware/validate.middleware';
import { authenticateMiddleware } from '../../authentication/middlewares/authenticate.middleware';
import { requirePermission } from '../../authentication/middlewares/authorize.middleware';
import { requireModuleEnabled } from '../../tenants/middleware/require-module-enabled.middleware';
import { notificationTemplateController } from '../controllers/notification-template.controller';
import { submitWhatsAppTemplateSchema, templateTypeParamSchema, updateTemplateSchema, whatsappEventKeyParamSchema } from '../validators/tenant-notification.validators';

export const notificationTemplateRouter: Router = Router();

const asyncHandler =
  <T extends (req: never, res: never) => Promise<void>>(fn: T) =>
  (req: Parameters<T>[0], res: Parameters<T>[1], next: (err?: unknown) => void) => {
    Promise.resolve(fn(req, res)).catch(next);
  };

const c = notificationTemplateController;

notificationTemplateRouter.use(authenticateMiddleware);
notificationTemplateRouter.use(requireModuleEnabled('notifications'));

/** @openapi { "/notifications/templates": { get: { tags: [Notification Templates], summary: "List all templates (this gym's text, else the platform default, else the built-in)", security: [{bearerAuth: []}], responses: { 200: { description: OK } } } } } */
notificationTemplateRouter.get('/', requirePermission('notifications:manage'), asyncHandler(c.list.bind(c)));

/** @openapi { "/notifications/templates/{type}": { patch: { tags: [Notification Templates], summary: "Customize a template for this tenant (applies immediately)", security: [{bearerAuth: []}], responses: { 200: { description: Updated } } } } } */
notificationTemplateRouter.patch('/:type', requirePermission('notifications:manage'), validate({ params: templateTypeParamSchema, body: updateTemplateSchema }), asyncHandler(c.update.bind(c)));

/** @openapi { "/notifications/templates/{type}": { delete: { tags: [Notification Templates], summary: "Drop this gym's changes and use the platform default again", security: [{bearerAuth: []}], responses: { 200: { description: Default } } } } } */
notificationTemplateRouter.delete('/:type', requirePermission('notifications:manage'), validate({ params: templateTypeParamSchema }), asyncHandler(c.reset.bind(c)));

/** A gym's own WhatsApp wording (needs super-admin approval) — mounted at `/notifications/whatsapp-templates`. */
export const tenantWhatsAppTemplateRouter: Router = Router();
tenantWhatsAppTemplateRouter.use(authenticateMiddleware);
tenantWhatsAppTemplateRouter.use(requireModuleEnabled('notifications'));
tenantWhatsAppTemplateRouter.use(requirePermission('notifications:manage'));

/** @openapi { "/notifications/whatsapp-templates": { get: { tags: [Notification Templates], summary: "WhatsApp messages with the text sent today and any open request", security: [{bearerAuth: []}], responses: { 200: { description: OK } } } } } */
tenantWhatsAppTemplateRouter.get('/', asyncHandler(c.listWhatsApp.bind(c)));

/** @openapi { "/notifications/whatsapp-templates/{eventKey}": { put: { tags: [Notification Templates], summary: "Send new WhatsApp wording for approval (replaces an open request)", security: [{bearerAuth: []}], responses: { 200: { description: Submitted }, 422: { description: Validation error } } } } } */
tenantWhatsAppTemplateRouter.put('/:eventKey', validate({ params: whatsappEventKeyParamSchema, body: submitWhatsAppTemplateSchema }), asyncHandler(c.submitWhatsApp.bind(c)));

/** @openapi { "/notifications/whatsapp-templates/{eventKey}/request": { delete: { tags: [Notification Templates], summary: "Withdraw a pending request or dismiss a rejected one", security: [{bearerAuth: []}], responses: { 200: { description: OK } } } } } */
tenantWhatsAppTemplateRouter.delete('/:eventKey/request', validate({ params: whatsappEventKeyParamSchema }), asyncHandler(c.cancelWhatsAppRequest.bind(c)));

/** @openapi { "/notifications/whatsapp-templates/{eventKey}": { delete: { tags: [Notification Templates], summary: "Stop using the gym's own approved template", security: [{bearerAuth: []}], responses: { 200: { description: OK } } } } } */
tenantWhatsAppTemplateRouter.delete('/:eventKey', validate({ params: whatsappEventKeyParamSchema }), asyncHandler(c.resetWhatsApp.bind(c)));
