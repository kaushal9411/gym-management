import { describe, expect, it } from 'vitest';

import { GYM_WHATSAPP_EVENTS, WHATSAPP_EVENTS, gymWhatsAppVariables, requiredWhatsAppVariables } from '../../admin-notification-settings/constants/whatsapp-events';
import { templateTextIssues, templateTextParams, toMetaBody } from '../../admin-notification-settings/utils/whatsapp-template.util';
import { updateWhatsAppTemplatesSchema } from '../../admin-notification-settings/validators/admin-whatsapp.validators';
import { findPlaceholderIssues } from '../../communications/utils/placeholder.util';
import { DEFAULT_TEMPLATES, PLATFORM_ONLY_EMAILS } from '../constants/default-templates';

import { toEffective } from './notification-template.service';

const def = DEFAULT_TEMPLATES.WELCOME_MESSAGE;
const platform = { subject: 'Platform subject', body: 'Platform body' };

describe('whose text is sent', () => {
  it('built-in -> super admin -> gym', () => {
    expect(toEffective(def, null, null)).toMatchObject({ titleTemplate: def.titleTemplate, textSource: 'BUILT_IN', isCustomized: false });
    expect(toEffective(def, null, platform)).toMatchObject({ titleTemplate: 'Platform subject', textSource: 'PLATFORM' });
    const own = { channels: def.channels, isActive: true, titleTemplate: 'Hi {{tenantName}}', bodyTemplate: 'Mine' };
    expect(toEffective(def, own, platform)).toMatchObject({ titleTemplate: 'Hi {{gymName}}', bodyTemplate: 'Mine', textSource: 'GYM', defaultTitle: 'Platform subject' });
  });

  it('a gym that only changed channels or on/off keeps following the super admin', () => {
    const row = { channels: ['PUSH' as const], isActive: false, titleTemplate: null, bodyTemplate: null };
    expect(toEffective(def, row, platform)).toMatchObject({ channels: ['PUSH'], isActive: false, bodyTemplate: 'Platform body', textSource: 'PLATFORM' });
  });

  it('button-sent emails cannot be switched off', () => {
    const row = { channels: ['PUSH' as const], isActive: false, titleTemplate: null, bodyTemplate: null };
    expect(toEffective(DEFAULT_TEMPLATES.INVOICE_SENT, row, null)).toMatchObject({ channels: ['EMAIL', 'WHATSAPP'], isActive: true });
  });

  it.each([...Object.values(DEFAULT_TEMPLATES), ...Object.values(PLATFORM_ONLY_EMAILS)])('built-in text only uses its own variables: $label', (t) => {
    expect(findPlaceholderIssues(`${t.titleTemplate} ${t.bodyTemplate}`, t.variables)).toEqual([]);
  });
});

describe('suggested WhatsApp texts', () => {
  it.each(GYM_WHATSAPP_EVENTS.map((e) => [e.key, e] as const))('%s is acceptable to a gym, to Meta and as a default', (_key, e) => {
    expect(templateTextIssues(e.suggestedText, gymWhatsAppVariables(e), requiredWhatsAppVariables(e))).toEqual([]);
    const mapping = { eventKey: e.key, templateName: e.suggestedName, languageCode: 'en', bodyText: e.suggestedText, bodyParams: templateTextParams(e.suggestedText) };
    expect(updateWhatsAppTemplatesSchema.safeParse({ templates: [mapping] }).success).toBe(true);
    // The order of the variables must follow the text, or members would see values in the wrong places.
    expect(updateWhatsAppTemplatesSchema.safeParse({ templates: [{ ...mapping, bodyParams: [...mapping.bodyParams].reverse() }] }).success).toBe(false);
  });

  it('names are unique and every variable has a sample', () => {
    expect(new Set(WHATSAPP_EVENTS.map((e) => e.suggestedName)).size).toBe(WHATSAPP_EVENTS.length);
    expect(WHATSAPP_EVENTS.flatMap((e) => Object.values(e.samples))).not.toContain('Sample');
  });
});

describe('WhatsApp text rules', () => {
  const issues = (text: string) => templateTextIssues(text, ['gymName', 'memberName'], ['gymName']);
  it('numbers placeholders the way Meta wants', () => {
    expect(toMetaBody('Hi {{memberName}} from {{ gymName }}, bye {{memberName}}!')).toBe('Hi {{1}} from {{2}}, bye {{3}}!');
  });
  it.each([
    ['starts with a placeholder', '{{gymName}} says hello'],
    ['ends with a placeholder', 'Hello from {{gymName}}'],
    ['has two placeholders touching', 'Hello {{memberName}} {{gymName}} team'],
    ['has an unknown placeholder', 'Hello {{code}} from {{gymName}} team'],
    ['misses the gym name', 'Hello {{memberName}}, welcome back'],
    ['has broken braces', 'Hello {{memberName} from {{gymName}} team'],
    ['is too long', `Hello from {{gymName}} ${'x'.repeat(900)}`],
  ])('refuses a text that %s', (_why, text) => {
    expect(issues(text).length).toBeGreaterThan(0);
  });
  it('accepts a normal message', () => {
    expect(issues('Hi {{memberName}}, welcome to {{gymName}}!')).toEqual([]);
  });
});
