import { Router } from 'express';

import { validate } from '../../../core/middleware/validate.middleware';
import { adminAuthenticateMiddleware } from '../../admin-auth/middlewares/admin-authenticate.middleware';
import { requireAdminPermission } from '../../admin-auth/middlewares/admin-authorize.middleware';
import { adminMessageTemplateController } from '../controllers/admin-message-template.controller';
import { adminNotificationSettingsController } from '../controllers/admin-notification-settings.controller';
import { adminWhatsAppController } from '../controllers/admin-whatsapp.controller';
import { updatePlatformNotificationCredentialSchema } from '../validators/admin-notification-settings.validators';
import {
  approveWhatsAppRequestSchema,
  emailTemplateKeyParamSchema,
  rejectWhatsAppRequestSchema,
  saveEmailTemplateSchema,
  testWhatsAppSchema,
  updateWhatsAppConfigSchema,
  updateWhatsAppTemplatesSchema,
  whatsappRequestIdParamSchema,
  whatsappRequestQuerySchema,
  whatsappUsageQuerySchema,
} from '../validators/admin-whatsapp.validators';

export const adminNotificationSettingsRouter: Router = Router();

const asyncHandler =
  <T extends (req: never, res: never) => Promise<void>>(fn: T) =>
  (req: Parameters<T>[0], res: Parameters<T>[1], next: (err?: unknown) => void) => {
    Promise.resolve(fn(req, res)).catch(next);
  };

adminNotificationSettingsRouter.use(adminAuthenticateMiddleware, requireAdminPermission('notification-settings:manage'));

/** @openapi { "/admin/notification-settings": { get: { tags: [Admin Notification Settings], summary: "Platform-wide SMTP + Kaleyra SMS credentials (secrets masked)", security: [{bearerAuth: []}], responses: { 200: { description: Credentials view } } } } } */
adminNotificationSettingsRouter.get('/', asyncHandler(adminNotificationSettingsController.getCredentials.bind(adminNotificationSettingsController)));

/** @openapi { "/admin/notification-settings": { patch: { tags: [Admin Notification Settings], summary: "Update platform-wide SMTP + Kaleyra SMS credentials — omit a secret field to leave it untouched, send '' to clear it", security: [{bearerAuth: []}], responses: { 200: { description: Updated } } } } } */
adminNotificationSettingsRouter.patch(
  '/',
  validate({ body: updatePlatformNotificationCredentialSchema }),
  asyncHandler(adminNotificationSettingsController.updateCredentials.bind(adminNotificationSettingsController)),
);

// ── WhatsApp (Meta WhatsApp Cloud API) — same `notification-settings:manage` gate as above (router-level `use`). ──
const wa = adminWhatsAppController;

/** @openapi { "/admin/notification-settings/whatsapp": { get: { tags: [Admin Notification Settings], summary: "Meta WhatsApp config - secrets never returned (accessTokenSet/Last4, appSecretSet), webhook URL + verify token", security: [{bearerAuth: []}], responses: { 200: { description: WhatsApp config view } } } } } */
adminNotificationSettingsRouter.get('/whatsapp', asyncHandler(wa.getConfig.bind(wa)));

/** @openapi { "/admin/notification-settings/whatsapp": { put: { tags: [Admin Notification Settings], summary: "Save Meta WhatsApp config (blank secrets keep the stored ones; '' clears a plain field)", security: [{bearerAuth: []}], responses: { 200: { description: WhatsApp config view }, 422: { description: Validation error } } } } } */
adminNotificationSettingsRouter.put('/whatsapp', validate({ body: updateWhatsAppConfigSchema }), asyncHandler(wa.updateConfig.bind(wa)));

/** @openapi { "/admin/notification-settings/whatsapp": { delete: { tags: [Admin Notification Settings], summary: "Remove the saved Meta WhatsApp credentials and verify token (template mapping kept)", security: [{bearerAuth: []}], responses: { 200: { description: WhatsApp config view } } } } } */
adminNotificationSettingsRouter.delete('/whatsapp', asyncHandler(wa.clearConfig.bind(wa)));

/** @openapi { "/admin/notification-settings/whatsapp/test": { post: { tags: [Admin Notification Settings], summary: "Send a test template (default hello_world / en_US) via Meta - sandbox only reaches allow-listed numbers", security: [{bearerAuth: []}], responses: { 200: { description: "ok + messageId, or ok false + error" } } } } } */
adminNotificationSettingsRouter.post('/whatsapp/test', validate({ body: testWhatsAppSchema }), asyncHandler(wa.sendTest.bind(wa)));

/** @openapi { "/admin/notification-settings/whatsapp/verify-token/regenerate": { post: { tags: [Admin Notification Settings], summary: "Generate a new webhook verify token", security: [{bearerAuth: []}], responses: { 200: { description: WhatsApp config view } } } } } */
adminNotificationSettingsRouter.post('/whatsapp/verify-token/regenerate', asyncHandler(wa.regenerateVerifyToken.bind(wa)));

/** @openapi { "/admin/notification-settings/whatsapp/templates": { get: { tags: [Admin Notification Settings], summary: "WhatsApp event to Meta template mapping + the event catalogue with allowed variables", security: [{bearerAuth: []}], responses: { 200: { description: Templates view } } } } } */
adminNotificationSettingsRouter.get('/whatsapp/templates', asyncHandler(wa.getTemplates.bind(wa)));

/** @openapi { "/admin/notification-settings/whatsapp/templates": { put: { tags: [Admin Notification Settings], summary: "Replace the WhatsApp template mapping (validated; every mapping must include gymName)", security: [{bearerAuth: []}], responses: { 200: { description: Templates view }, 422: { description: Validation error } } } } } */
adminNotificationSettingsRouter.put('/whatsapp/templates', validate({ body: updateWhatsAppTemplatesSchema }), asyncHandler(wa.updateTemplates.bind(wa)));

/** @openapi { "/admin/notification-settings/whatsapp/usage": { get: { tags: [Admin Notification Settings], summary: "WhatsApp message counts per gym for a month (sent/delivered/read/failed/skipped)", security: [{bearerAuth: []}], parameters: [{ in: query, name: month, schema: { type: string, example: "2026-12" } }], responses: { 200: { description: Usage view } } } } } */
adminNotificationSettingsRouter.get('/whatsapp/usage', validate({ query: whatsappUsageQuerySchema }), asyncHandler(wa.usage.bind(wa)));

// ── Default email texts, and gyms' own WhatsApp texts waiting for review. ──
const mt = adminMessageTemplateController;

/** @openapi { "/admin/notification-settings/email-templates": { get: { tags: [Admin Notification Settings], summary: "Default email / app-message texts", security: [{bearerAuth: []}], responses: { 200: { description: Templates } } } } } */
adminNotificationSettingsRouter.get('/email-templates', asyncHandler(mt.listEmail.bind(mt)));

/** @openapi { "/admin/notification-settings/email-templates/{key}": { put: { tags: [Admin Notification Settings], summary: "Set the default text of a message type", security: [{bearerAuth: []}], responses: { 200: { description: Saved }, 422: { description: Validation error } } } } } */
adminNotificationSettingsRouter.put('/email-templates/:key', validate({ params: emailTemplateKeyParamSchema, body: saveEmailTemplateSchema }), asyncHandler(mt.saveEmail.bind(mt)));

/** @openapi { "/admin/notification-settings/email-templates/{key}": { delete: { tags: [Admin Notification Settings], summary: "Remove the default text (the built-in one applies again)", security: [{bearerAuth: []}], responses: { 200: { description: Built-in text } } } } } */
adminNotificationSettingsRouter.delete('/email-templates/:key', validate({ params: emailTemplateKeyParamSchema }), asyncHandler(mt.removeEmail.bind(mt)));

/** @openapi { "/admin/notification-settings/whatsapp/requests": { get: { tags: [Admin Notification Settings], summary: "Gyms' WhatsApp template requests by status", security: [{bearerAuth: []}], responses: { 200: { description: Requests } } } } } */
adminNotificationSettingsRouter.get('/whatsapp/requests', validate({ query: whatsappRequestQuerySchema }), asyncHandler(mt.listRequests.bind(mt)));

/** @openapi { "/admin/notification-settings/whatsapp/requests/{id}/approve": { post: { tags: [Admin Notification Settings], summary: "Approve a gym's template (after Meta approved it)", security: [{bearerAuth: []}], responses: { 200: { description: Approved }, 409: { description: Already handled }, 422: { description: Not approved by Meta } } } } } */
adminNotificationSettingsRouter.post('/whatsapp/requests/:id/approve', validate({ params: whatsappRequestIdParamSchema, body: approveWhatsAppRequestSchema }), asyncHandler(mt.approve.bind(mt)));

/** @openapi { "/admin/notification-settings/whatsapp/requests/{id}/reject": { post: { tags: [Admin Notification Settings], summary: "Reject a gym's template with a reason", security: [{bearerAuth: []}], responses: { 200: { description: Rejected }, 409: { description: Already handled } } } } } */
adminNotificationSettingsRouter.post('/whatsapp/requests/:id/reject', validate({ params: whatsappRequestIdParamSchema, body: rejectWhatsAppRequestSchema }), asyncHandler(mt.reject.bind(mt)));

/** @openapi { "/admin/notification-settings/whatsapp/requests/{id}/revoke": { post: { tags: [Admin Notification Settings], summary: "Stop using a gym's approved template", security: [{bearerAuth: []}], responses: { 200: { description: Revoked }, 409: { description: Already handled } } } } } */
adminNotificationSettingsRouter.post('/whatsapp/requests/:id/revoke', validate({ params: whatsappRequestIdParamSchema }), asyncHandler(mt.revoke.bind(mt)));
