import { describe, expect, it } from 'vitest';

import { updateWhatsAppTemplatesSchema } from '../../admin-notification-settings/validators/admin-whatsapp.validators';
import { DEFAULT_TEMPLATES } from '../../tenant-notifications/constants/default-templates';

import { AUTOMATION_RULES } from './automation-rules';

describe('WhatsApp is a default channel wherever email is', () => {
  it.each(Object.values(DEFAULT_TEMPLATES).map((t) => [t.type, t.channels] as const))('template %s', (_type, channels) => {
    expect(channels.includes('WHATSAPP')).toBe(channels.includes('EMAIL'));
  });

  it.each(Object.values(AUTOMATION_RULES).map((r) => [r.key, r.defaultChannels] as const))('automation %s', (_key, channels) => {
    expect(channels.includes('WHATSAPP')).toBe(channels.includes('EMAIL'));
  });
});

describe('login OTP template mapping', () => {
  const map = (t: Record<string, unknown>) => updateWhatsAppTemplatesSchema.safeParse({ templates: [{ templateName: 'login_otp', languageCode: 'en', ...t }] }).success;
  it('takes exactly the code, with no gym name', () => {
    expect(map({ eventKey: 'LOGIN_OTP', bodyParams: ['code'] })).toBe(true);
    expect(map({ eventKey: 'LOGIN_OTP', bodyParams: [] })).toBe(false);
    expect(map({ eventKey: 'LOGIN_OTP', bodyParams: ['gymName', 'code'] })).toBe(false);
  });
  it('a code can never be mapped into a normal message, which still needs gymName', () => {
    expect(map({ eventKey: 'PAYMENT_SUCCESS', bodyParams: ['gymName', 'code'] })).toBe(false);
    expect(map({ eventKey: 'PAYMENT_SUCCESS', bodyParams: ['amount'] })).toBe(false);
  });
});
