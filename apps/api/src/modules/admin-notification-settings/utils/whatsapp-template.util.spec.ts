import { describe, expect, it } from 'vitest';

import { buildWhatsAppTemplate, maskPhoneDigits, sanitizeTemplateParam, toWhatsAppNumber } from './whatsapp-template.util';

describe('buildWhatsAppTemplate', () => {
  it('fills body/header variables in the mapped order, gym name included', () => {
    const t = buildWhatsAppTemplate(
      { eventKey: 'MEMBERSHIP_EXPIRING', templateName: 'plan_expiring', languageCode: 'en', bodyParams: ['firstName', 'gymName', 'planName', 'endDate'], headerParams: ['gymName'] },
      { firstName: 'Asha', gymName: 'Iron Paradise', planName: 'Gold', endDate: '26 Oct 2026', unused: 'x' },
    );
    expect(t).toEqual({ name: 'plan_expiring', languageCode: 'en', bodyParams: ['Asha', 'Iron Paradise', 'Gold', '26 Oct 2026'], headerParams: ['Iron Paradise'] });
  });

  it('never sends an empty parameter and strips new-lines/tabs (Meta rejects both)', () => {
    const t = buildWhatsAppTemplate({ eventKey: 'CAMPAIGN', templateName: 'gym_update', languageCode: 'en', bodyParams: ['gymName', 'message', 'missing'], headerParams: [] }, { gymName: 'Iron', message: 'Line 1\n\nLine\t2     end' });
    expect(t.bodyParams).toEqual(['Iron', 'Line 1 Line 2 end', '-']);
  });

  it('caps very long values', () => {
    expect(sanitizeTemplateParam('x'.repeat(5000)).length).toBeLessThanOrEqual(900);
  });
});

describe('toWhatsAppNumber (digits-only E.164)', () => {
  it.each([
    ['9876543210', '919876543210'],
    ['+91 98765 43210', '919876543210'],
    ['098765-43210', '919876543210'],
    ['0091 9876543210', '919876543210'],
    ['+1 415 555 0100', '14155550100'],
  ])('%s -> %s', (input, expected) => {
    expect(toWhatsAppNumber(input)).toBe(expected);
  });

  it('rejects garbage', () => {
    expect(toWhatsAppNumber('12345')).toBeNull();
    expect(toWhatsAppNumber('abc')).toBeNull();
  });

  it('masks all but the last 4 digits', () => {
    expect(maskPhoneDigits('+91 98765 43210')).toBe('********3210');
  });
});
