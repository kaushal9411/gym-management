import { z } from 'zod';

import { LOGIN_OTP_WHATSAPP_EVENT, WHATSAPP_EVENT_KEYS, requiredWhatsAppVariables, whatsappEventDef } from '../constants/whatsapp-events';
import { MAX_TEMPLATE_TEXT, templateTextIssues, templateTextParams } from '../utils/whatsapp-template.util';

/** Blank secret inputs arrive as `''` — "not provided", keep the stored one. */
const blankToUndefined = (value: unknown) => (typeof value === 'string' && value.trim() === '' ? undefined : value);

const numericId = (label: string) =>
  z.union([z.literal(''), z.string().trim().regex(/^\d{5,30}$/, `${label} must be the numeric id shown in Meta's WhatsApp > API Setup`)]).optional();

export const TEMPLATE_NAME_PATTERN = /^[a-z0-9_]{1,512}$/;
export const LANGUAGE_CODE_PATTERN = /^[a-z]{2,3}(_[A-Z]{2,3})?$/;

export const updateWhatsAppConfigSchema = z
  .object({
    enabled: z.boolean().optional(),
    phoneNumberId: numericId('Phone number ID'),
    wabaId: numericId('WhatsApp Business Account ID'),
    /** `''` = clear back to the env / default version. */
    graphApiVersion: z.union([z.literal(''), z.string().trim().regex(/^v\d{1,3}\.\d{1,2}$/, 'Graph API version looks like v25.0')]).optional(),
    accessToken: z.preprocess(blankToUndefined, z.string().trim().min(20, 'Access token looks too short').max(2000).optional()),
    appSecret: z.preprocess(blankToUndefined, z.string().trim().min(16, 'App secret looks too short').max(200).optional()),
  })
  .strict();

export const testWhatsAppSchema = z
  .object({
    to: z.string().trim().min(8, 'Enter the recipient phone number').max(25).regex(/^[+\d][\d\s-]+$/, 'Phone number may contain digits, spaces, - and a leading +'),
    templateName: z.preprocess(blankToUndefined, z.string().trim().regex(TEMPLATE_NAME_PATTERN, 'Template names are lowercase letters, digits and _').default('hello_world')),
    languageCode: z.preprocess(blankToUndefined, z.string().trim().regex(LANGUAGE_CODE_PATTERN, 'Language code looks like en or en_US').default('en_US')),
    /** Optional body variables for a template that has them (hello_world has none). */
    bodyParams: z.array(z.string().trim().min(1).max(200)).max(10).optional(),
  })
  .strict();

const templateMappingSchema = z
  .object({
    eventKey: z.enum(WHATSAPP_EVENT_KEYS as [string, ...string[]]),
    templateName: z.string().trim().regex(TEMPLATE_NAME_PATTERN, 'Template names are lowercase letters, digits and _ (exactly as approved in Meta)'),
    languageCode: z.string().trim().regex(LANGUAGE_CODE_PATTERN, 'Language code looks like en or en_US'),
    bodyParams: z.array(z.string().trim().min(1)).max(10, 'At most 10 body variables'),
    headerParams: z.array(z.string().trim().min(1)).max(1, 'A text header has at most one variable').default([]),
    /** The template has an image header in Meta, filled with each gym's logo. */
    logoHeader: z.boolean().optional(),
    /** The wording with named placeholders, shown to gyms; `bodyParams` must list its placeholders in order. */
    bodyText: z.string().trim().max(MAX_TEMPLATE_TEXT).nullish(),
  })
  .strict();

export const updateWhatsAppTemplatesSchema = z
  .object({ templates: z.array(templateMappingSchema).max(WHATSAPP_EVENT_KEYS.length) })
  .strict()
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    value.templates.forEach((t, i) => {
      if (seen.has(t.eventKey)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['templates', i, 'eventKey'], message: `${t.eventKey} is mapped twice` });
      seen.add(t.eventKey);
      const allowed = new Set(whatsappEventDef(t.eventKey)?.variables ?? []);
      [...t.bodyParams, ...t.headerParams].forEach((name) => {
        if (!allowed.has(name)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['templates', i], message: `"${name}" is not available for ${t.eventKey}` });
      });
      if (t.eventKey === LOGIN_OTP_WHATSAPP_EVENT) {
        // Meta fixes the wording of authentication templates, so there is no gym name to fill in — only the code.
        if (t.bodyText) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['templates', i, 'bodyText'], message: 'Meta fixes the wording of login codes' });
        if (t.logoHeader) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['templates', i, 'logoHeader'], message: 'Meta does not allow a logo on login codes' });
        if (t.bodyParams.length !== 1 || t.headerParams.length > 0) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['templates', i, 'bodyParams'], message: 'The login OTP template takes exactly one variable: code' });
        }
      } else if (![...t.bodyParams, ...t.headerParams].includes('gymName')) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['templates', i, 'bodyParams'], message: 'Include gymName so members can see which gym the message is from' });
      }
      if (t.logoHeader && t.headerParams.length) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['templates', i, 'headerParams'], message: 'The header is either the gym logo or a text, not both' });
      }
      if (t.bodyText && t.eventKey !== LOGIN_OTP_WHATSAPP_EVENT) {
        const def = whatsappEventDef(t.eventKey)!;
        templateTextIssues(t.bodyText, def.variables, requiredWhatsAppVariables(def)).forEach((message) => ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['templates', i, 'bodyText'], message }));
        if (templateTextParams(t.bodyText).join() !== t.bodyParams.join()) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['templates', i, 'bodyParams'], message: 'The variables do not match the message text' });
        }
      }
    });
  });

export const whatsappUsageQuerySchema = z.object({
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'month must be YYYY-MM')
    .optional(),
});

export const emailTemplateKeyParamSchema = z.object({ key: z.string().trim().min(1).max(80) });
export const saveEmailTemplateSchema = z.object({ subject: z.string().trim().min(1).max(200), body: z.string().trim().min(1).max(4000) }).strict();

export const whatsappRequestQuerySchema = z.object({ status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).default('PENDING') });
export const whatsappRequestIdParamSchema = z.object({ id: z.string().uuid() });
export const approveWhatsAppRequestSchema = z
  .object({
    templateName: z.string().trim().regex(TEMPLATE_NAME_PATTERN, 'Template names are lowercase letters, digits and _ (exactly as approved in Meta)'),
    languageCode: z.string().trim().regex(LANGUAGE_CODE_PATTERN, 'Language code looks like en or en_US'),
  })
  .strict();
export const rejectWhatsAppRequestSchema = z.object({ reason: z.string().trim().min(1, 'Tell the gym what to change').max(500) }).strict();

export type UpdateWhatsAppConfigInput = z.infer<typeof updateWhatsAppConfigSchema>;
export type TestWhatsAppInput = z.infer<typeof testWhatsAppSchema>;
export type UpdateWhatsAppTemplatesInput = z.infer<typeof updateWhatsAppTemplatesSchema>;
