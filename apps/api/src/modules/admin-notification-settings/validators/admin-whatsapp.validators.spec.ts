import { describe, expect, it } from 'vitest';

import { testWhatsAppSchema, updateWhatsAppConfigSchema, updateWhatsAppTemplatesSchema, whatsappUsageQuerySchema } from './admin-whatsapp.validators';

describe('updateWhatsAppConfigSchema', () => {
  it('accepts numeric ids, a vNN.N version and blank secrets (= keep stored)', () => {
    const parsed = updateWhatsAppConfigSchema.parse({ phoneNumberId: '109876543210', wabaId: '', graphApiVersion: 'v25.0', accessToken: '  ', appSecret: '' });
    expect(parsed.accessToken).toBeUndefined();
    expect(parsed.appSecret).toBeUndefined();
    expect(parsed.wabaId).toBe('');
  });

  it('rejects malformed values and unknown keys', () => {
    expect(updateWhatsAppConfigSchema.safeParse({ phoneNumberId: '+1 555' }).success).toBe(false);
    expect(updateWhatsAppConfigSchema.safeParse({ graphApiVersion: '25' }).success).toBe(false);
    expect(updateWhatsAppConfigSchema.safeParse({ accessToken: 'short' }).success).toBe(false);
    expect(updateWhatsAppConfigSchema.safeParse({ kaleyraWhatsappNumber: '+1555' }).success).toBe(false);
  });
});

describe('testWhatsAppSchema', () => {
  it('defaults to hello_world / en_US', () => {
    expect(testWhatsAppSchema.parse({ to: '+91 98765 43210' })).toMatchObject({ templateName: 'hello_world', languageCode: 'en_US' });
  });
  it('rejects a bad phone / template name', () => {
    expect(testWhatsAppSchema.safeParse({ to: 'abc' }).success).toBe(false);
    expect(testWhatsAppSchema.safeParse({ to: '9876543210', templateName: 'Hello World' }).success).toBe(false);
  });
});

describe('updateWhatsAppTemplatesSchema', () => {
  const ok = { eventKey: 'MEMBERSHIP_EXPIRING', templateName: 'plan_expiring', languageCode: 'en', bodyParams: ['gymName', 'firstName', 'planName', 'endDate'] };

  it('accepts a valid mapping (headerParams default to [])', () => {
    expect(updateWhatsAppTemplatesSchema.parse({ templates: [ok] }).templates[0]!.headerParams).toEqual([]);
  });

  it('requires gymName somewhere in the variables', () => {
    expect(updateWhatsAppTemplatesSchema.safeParse({ templates: [{ ...ok, bodyParams: ['firstName'] }] }).success).toBe(false);
    expect(updateWhatsAppTemplatesSchema.safeParse({ templates: [{ ...ok, bodyParams: ['firstName'], headerParams: ['gymName'] }] }).success).toBe(true);
  });

  it('rejects unknown events, variables not available for the event, and duplicates', () => {
    expect(updateWhatsAppTemplatesSchema.safeParse({ templates: [{ ...ok, eventKey: 'NOPE' }] }).success).toBe(false);
    expect(updateWhatsAppTemplatesSchema.safeParse({ templates: [{ ...ok, bodyParams: ['gymName', 'className'] }] }).success).toBe(false);
    expect(updateWhatsAppTemplatesSchema.safeParse({ templates: [ok, ok] }).success).toBe(false);
  });
});

describe('whatsappUsageQuerySchema', () => {
  it('validates YYYY-MM', () => {
    expect(whatsappUsageQuerySchema.safeParse({ month: '2026-12' }).success).toBe(true);
    expect(whatsappUsageQuerySchema.safeParse({ month: '2026-13' }).success).toBe(false);
    expect(whatsappUsageQuerySchema.safeParse({}).success).toBe(true);
  });
});
