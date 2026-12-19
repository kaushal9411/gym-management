import { describe, expect, it } from 'vitest';

import { templateTextIssues, templateTextParams } from '../utils/whatsapp-template.util';

import { GYM_WHATSAPP_EVENTS, gymWhatsAppVariables, requiredGymWhatsAppVariables, WHATSAPP_EVENTS } from './whatsapp-events';

describe('suggested WhatsApp templates', () => {
  it.each(GYM_WHATSAPP_EVENTS.map((e) => [e.key, e] as const))('%s is acceptable to Meta and carries the gym name and phone', (_key, def) => {
    expect(templateTextIssues(def.suggestedText, gymWhatsAppVariables(def), requiredGymWhatsAppVariables(def))).toEqual([]);
    const params = templateTextParams(def.suggestedText);
    const fixedWords = def.suggestedText.replace(/\{\{\w+\}\}/g, ' ').match(/[A-Za-z]+/g)!.length;
    expect(fixedWords, 'Meta: too many variables for its length').toBeGreaterThanOrEqual(params.length * 2.5);
    for (const name of params) expect(def.samples[name], name).not.toBe('Sample');
  });

  it('uses each template name once', () => {
    const names = WHATSAPP_EVENTS.map((e) => e.suggestedName);
    expect(new Set(names).size).toBe(names.length);
  });
});
