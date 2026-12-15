import { z } from 'zod';

import { WHATSAPP_EVENT_KEYS, whatsappEventDef } from '../constants/whatsapp-events';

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
      if (![...t.bodyParams, ...t.headerParams].includes('gymName')) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['templates', i, 'bodyParams'], message: 'Include gymName so members can see which gym the message is from' });
      }
    });
  });

export const whatsappUsageQuerySchema = z.object({
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'month must be YYYY-MM')
    .optional(),
});

export type UpdateWhatsAppConfigInput = z.infer<typeof updateWhatsAppConfigSchema>;
export type TestWhatsAppInput = z.infer<typeof testWhatsAppSchema>;
export type UpdateWhatsAppTemplatesInput = z.infer<typeof updateWhatsAppTemplatesSchema>;
