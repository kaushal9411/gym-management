import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  branding: {} as Record<string, unknown>,
  mapping: null as Record<string, unknown> | null,
  lookups: [] as string[],
  gateCalls: [] as string[],
  logs: [] as Array<Record<string, unknown>>,
  whatsapp: [] as Array<Record<string, unknown>>,
  sms: [] as Array<Record<string, unknown>>,
}));

vi.mock('../../admin-notification-settings/services/whatsapp-config.service', () => ({
  findWhatsAppTemplate: async (_tenantId: string, key: string) => {
    state.lookups.push(key);
    return state.mapping;
  },
}));
vi.mock('../../tenant-notifications/services/channel-gate.service', () => ({
  checkAndConsumeChannelQuota: async (_t: string, channel: string) => {
    state.gateCalls.push(channel);
    return { allowed: true };
  },
}));
vi.mock('../../tenant-notifications/repositories/notification-delivery-log.repository', () => ({
  recordNotificationDelivery: async (input: Record<string, unknown>) => {
    state.logs.push(input);
    return 'log-1';
  },
}));
vi.mock('../../../infrastructure/queue/whatsapp.queue', () => ({ enqueueWhatsApp: async (d: Record<string, unknown>) => void state.whatsapp.push(d) }));
vi.mock('../../../infrastructure/queue/sms.queue', () => ({ enqueueSms: async (d: Record<string, unknown>) => void state.sms.push(d) }));
vi.mock('../../../infrastructure/queue/email.queue', () => ({ enqueueEmail: vi.fn() }));
vi.mock('../../../infrastructure/queue/push.queue', () => ({ enqueuePush: vi.fn() }));
vi.mock('../../../infrastructure/mail/branding', () => ({ loadEmailBranding: async () => state.branding }));
vi.mock('../../../config/env', () => ({ env: { publicUrl: 'https://api.test' } }));
vi.mock('../../../infrastructure/database/tenant-scoped-client', () => ({ getTenantScopedClient: vi.fn() }));

import type { MemberProfile } from '../repositories/audience.repository';

import { NO_WHATSAPP_TEMPLATE_MESSAGE, gateAndEnqueue, prepareWhatsAppTemplate, sendToMember } from './channel-sender.service';

const member = { id: 'm1', phone: '9876543210', email: null, deviceTokens: [] } as unknown as MemberProfile;

beforeEach(() => {
  state.mapping = null;
  state.lookups = [];
  state.gateCalls = [];
  state.logs = [];
  state.whatsapp = [];
  state.sms = [];
});

describe('WhatsApp sends go through the template mapping', () => {
  it('skips with a recorded reason (and no quota consumed) when the event has no template', async () => {
    const r = await sendToMember({ tenantId: 't1', channel: 'WHATSAPP', member, title: 'Hi', body: 'Body', category: 'GENERAL', inboxViaPush: false, whatsappEvent: { eventKey: 'MEMBERSHIP_EXPIRING', vars: { gymName: 'Iron' } } });
    expect(r).toMatchObject({ outcome: 'SKIPPED', status: 'SKIPPED_DISABLED', error: NO_WHATSAPP_TEMPLATE_MESSAGE, deliveryLogId: 'log-1' });
    expect(state.lookups).toEqual(['MEMBERSHIP_EXPIRING']);
    expect(state.gateCalls).toEqual([]);
    expect(state.whatsapp).toEqual([]);
    expect(state.logs[0]).toMatchObject({ channel: 'WHATSAPP', status: 'SKIPPED_DISABLED', errorMessage: NO_WHATSAPP_TEMPLATE_MESSAGE, recipient: '+919876543210' });
  });

  it('enqueues the approved template with variables in mapped order, gym name included', async () => {
    state.mapping = { eventKey: 'MEMBERSHIP_EXPIRING', templateName: 'plan_expiring', languageCode: 'en', bodyParams: ['firstName', 'gymName', 'endDate'], headerParams: [] };
    const r = await sendToMember({
      tenantId: 't1',
      channel: 'WHATSAPP',
      member,
      title: 'Plan ends soon',
      body: 'Renew now',
      category: 'MEMBERSHIP',
      inboxViaPush: false,
      campaignRecipientId: 'cr-1',
      whatsappEvent: { eventKey: 'MEMBERSHIP_EXPIRING', vars: { firstName: 'Asha', gymName: 'Iron Paradise', endDate: '26 Oct 2026' } },
    });
    expect(r).toEqual({ outcome: 'HANDED_OVER' });
    expect(state.gateCalls).toEqual(['WHATSAPP']);
    expect(state.whatsapp[0]).toEqual({
      tenantId: 't1',
      to: '+919876543210',
      body: 'Plan ends soon\nRenew now',
      template: { name: 'plan_expiring', languageCode: 'en', bodyParams: ['Asha', 'Iron Paradise', '26 Oct 2026'], headerParams: [] },
      campaignRecipientId: 'cr-1',
    });
  });

  it('free-text campaigns use the CAMPAIGN mapping with the rendered message as a variable', async () => {
    state.mapping = { eventKey: 'CAMPAIGN', templateName: 'gym_update', languageCode: 'en', bodyParams: ['gymName', 'message'], headerParams: [] };
    await sendToMember({ tenantId: 't1', channel: 'WHATSAPP', member, title: 'Diwali offer', body: '20% off this week', category: 'GENERAL', inboxViaPush: false, whatsappEvent: { eventKey: 'CAMPAIGN', vars: { gymName: 'Iron' } } });
    expect(state.lookups).toEqual(['CAMPAIGN']);
    expect((state.whatsapp[0]!.template as { bodyParams: string[] }).bodyParams).toEqual(['Iron', '20% off this week']);
  });

  it('defaults to the CAMPAIGN mapping when no event is given', async () => {
    await gateAndEnqueue({ tenantId: 't1', channel: 'WHATSAPP', to: '+919876543210', content: 'x' });
    expect(state.lookups).toEqual(['CAMPAIGN']);
  });

  it('SMS is unaffected: no template lookup, straight to the Kaleyra SMS queue', async () => {
    const r = await sendToMember({ tenantId: 't1', channel: 'SMS', member, title: 'Hi', body: 'Body', category: 'GENERAL', inboxViaPush: false });
    expect(r).toEqual({ outcome: 'HANDED_OVER' });
    expect(state.lookups).toEqual([]);
    expect(state.sms[0]).toEqual({ tenantId: 't1', to: '+919876543210', body: 'Hi\nBody', campaignRecipientId: undefined });
  });
});

describe('gym phone and logo', () => {
  const ctx = { eventKey: 'CAMPAIGN', vars: { gymName: 'Iron' } };
  const mapping = { eventKey: 'CAMPAIGN', templateName: 'gym_update', languageCode: 'en', bodyParams: ['gymName', 'gymPhone'], headerParams: [], logoHeader: true };

  it('fills both from the gym', async () => {
    state.mapping = mapping;
    state.branding = { logoUrl: 'https://cdn.test/iron.png', supportPhone: '98765 43210' };
    expect(await prepareWhatsAppTemplate('t1', ctx)).toMatchObject({ bodyParams: ['Iron', '98765 43210'], headerImageUrl: 'https://cdn.test/iron.png' });
  });

  it('still sends a complete message when the gym entered neither', async () => {
    state.mapping = mapping;
    state.branding = {};
    expect(await prepareWhatsAppTemplate('t1', ctx)).toMatchObject({ bodyParams: ['Iron', 'the front desk'], headerImageUrl: 'https://api.test/brand/whatsapp-header.png' });
  });

  it('sends no image to a template approved without one', async () => {
    state.mapping = { ...mapping, logoHeader: false };
    expect(await prepareWhatsAppTemplate('t1', ctx)).not.toHaveProperty('headerImageUrl');
  });
});
