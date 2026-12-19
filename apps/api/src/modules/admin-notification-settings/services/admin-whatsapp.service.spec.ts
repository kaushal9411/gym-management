import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  inMeta: 'UNKNOWN' as unknown,
  row: null as Record<string, unknown> | null,
  updates: [] as Array<Record<string, unknown>>,
  creates: [] as Array<Record<string, unknown>>,
  audits: [] as Array<Record<string, unknown>>,
  invalidations: 0,
  groups: [] as Array<Record<string, unknown>>,
  groupByArgs: null as Record<string, unknown> | null,
  sendResult: { messageId: 'wamid.T1' } as Record<string, unknown> | Error,
  sendCalls: [] as Array<Record<string, unknown>>,
}));

vi.mock('../../../config/env', () => ({
  env: { publicUrl: 'https://api.fitcloud.test/', apiVersion: 'v1', metaWhatsApp: {} },
}));
vi.mock('../../../core/logging/logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock('../../../core/security/encryption.util', () => ({
  encryptSecret: (plain: string) => `enc(${plain})`,
  decryptSecret: (stored: string) => stored.replace(/^enc\(/, '').replace(/\)$/, ''),
}));
vi.mock('../../tenant-notifications/services/channel-gate.service', () => ({ currentPeriodKey: () => '2026-12' }));
vi.mock('../../../infrastructure/database/prisma', () => ({
  prisma: {
    platformNotificationCredential: {
      findFirst: async () => state.row,
      update: async (args: { data: Record<string, unknown> }) => {
        state.updates.push(args.data);
        state.row = { ...(state.row ?? {}), ...args.data };
        return state.row;
      },
      create: async (args: { data: Record<string, unknown> }) => {
        state.creates.push(args.data);
        state.row = { id: 'row-1', metaWaEnabled: true, metaWaTemplates: [], ...args.data };
        return { id: 'row-1' };
      },
    },
    notificationDeliveryLog: {
      groupBy: async (args: Record<string, unknown>) => {
        state.groupByArgs = args;
        return state.groups;
      },
    },
    tenant: { findMany: async () => [{ id: 't1', name: 'Iron Paradise' }, { id: 't2', name: 'Zen Fitness' }] },
  },
}));
vi.mock('../../admin-audit/repositories/admin-audit-log.repository', () => ({
  adminAuditLogRepository: { record: async (input: Record<string, unknown>) => void state.audits.push(input) },
}));
vi.mock('./whatsapp-config.service', async (orig) => {
  const real = await orig<WhatsAppConfigModule>();
  return {
    ...real,
    invalidateWhatsAppConfigCache: () => {
      state.invalidations += 1;
    },
  };
});
vi.mock('../../../infrastructure/whatsapp/meta-whatsapp.client', () => ({
  metaWhatsAppClient: {
    findTemplate: async () => state.inMeta,
    sendTemplate: async (msg: Record<string, unknown>) => {
      state.sendCalls.push(msg);
      if (state.sendResult instanceof Error) throw state.sendResult;
      return state.sendResult;
    },
  },
}));

import { AdminWhatsAppService, aggregateWhatsAppUsage } from './admin-whatsapp.service';
import type * as WhatsAppConfigModuleNs from './whatsapp-config.service';

type WhatsAppConfigModule = typeof WhatsAppConfigModuleNs;

const service = new AdminWhatsAppService();

beforeEach(() => {
  state.row = null;
  state.updates = [];
  state.creates = [];
  state.audits = [];
  state.invalidations = 0;
  state.groups = [];
  state.sendCalls = [];
  state.sendResult = { messageId: 'wamid.T1' };
});

describe('AdminWhatsAppService config', () => {
  it('view never returns a secret — only set flags, last 4, webhook URL and verify token', async () => {
    state.row = { id: 'row-1', metaWaEnabled: true, metaWaPhoneNumberId: '1098765432', metaWaAccessTokenEncrypted: 'enc(EAAG-very-secret-token-WXYZ)', metaWaAppSecretEncrypted: 'enc(app-secret-123456789)', metaWaVerifyToken: 'fc_wa_tok', metaWaTemplates: [], updatedAt: new Date() };
    const view = await service.getView();
    expect(view).toMatchObject({ configured: true, accessTokenSet: true, accessTokenLast4: 'WXYZ', appSecretSet: true, verifyToken: 'fc_wa_tok', webhookUrl: 'https://api.fitcloud.test/api/v1/webhook/whatsapp', graphApiVersion: 'v25.0' });
    const json = JSON.stringify(view);
    expect(json).not.toContain('EAAG-very-secret-token');
    expect(json).not.toContain('app-secret-123456789');
  });

  it('save encrypts secrets, generates a verify token when absent, invalidates the cache and audits without secrets', async () => {
    await service.update({ phoneNumberId: '1098765432', accessToken: 'EAAG-new-token-123456789', appSecret: 'app-secret-abcdefgh' }, 'admin-1', 'SUPER_ADMIN');
    expect(state.creates[0]).toMatchObject({ metaWaPhoneNumberId: '1098765432', metaWaAccessTokenEncrypted: 'enc(EAAG-new-token-123456789)', metaWaAppSecretEncrypted: 'enc(app-secret-abcdefgh)' });
    expect(String(state.creates[0]!.metaWaVerifyToken)).toMatch(/^fc_wa_[0-9a-f]{48}$/);
    expect(state.invalidations).toBe(1);
    expect(state.audits[0]).toMatchObject({ action: 'admin.whatsapp_config_updated', after: { accessTokenReplaced: true, appSecretReplaced: true } });
    expect(JSON.stringify(state.audits)).not.toContain('EAAG-new-token');
  });

  it('omitted secrets are kept, an existing verify token is not regenerated, "" clears a plain field', async () => {
    state.row = { id: 'row-1', metaWaEnabled: true, metaWaVerifyToken: 'keep-me', metaWaAccessTokenEncrypted: 'enc(old)', metaWaTemplates: [] };
    await service.update({ wabaId: '', enabled: false }, 'admin-1', 'SUPER_ADMIN');
    expect(state.updates[0]).toMatchObject({ metaWaWabaId: null, metaWaEnabled: false });
    expect(state.updates[0]).not.toHaveProperty('metaWaAccessTokenEncrypted');
    expect(state.updates[0]).not.toHaveProperty('metaWaVerifyToken');
  });

  it('clear wipes every saved Meta credential and the verify token', async () => {
    state.row = { id: 'row-1', metaWaEnabled: false, metaWaPhoneNumberId: '1', metaWaAccessTokenEncrypted: 'enc(x)', metaWaAppSecretEncrypted: 'enc(y)', metaWaVerifyToken: 'v', metaWaTemplates: [] };
    const view = await service.clear('admin-1', 'SUPER_ADMIN');
    expect(state.updates[0]).toMatchObject({ metaWaPhoneNumberId: null, metaWaAccessTokenEncrypted: null, metaWaAppSecretEncrypted: null, metaWaVerifyToken: null, metaWaEnabled: true });
    expect(view.configured).toBe(false);
    expect(state.audits[0]!.action).toBe('admin.whatsapp_config_removed');
  });

  it('regenerate issues a new verify token', async () => {
    state.row = { id: 'row-1', metaWaEnabled: true, metaWaVerifyToken: 'old', metaWaTemplates: [] };
    const view = await service.regenerateVerifyToken('admin-1', 'SUPER_ADMIN');
    expect(view.verifyToken).not.toBe('old');
    expect(view.verifyToken).toMatch(/^fc_wa_/);
    expect(state.invalidations).toBe(1);
  });
});

describe('AdminWhatsAppService.sendTest', () => {
  it('returns a clear "not configured" error and never calls Meta without credentials', async () => {
    const r = await service.sendTest({ to: '9876543210', templateName: 'hello_world', languageCode: 'en_US' }, 'admin-1', 'SUPER_ADMIN');
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/not configured/);
    expect(state.sendCalls).toHaveLength(0);
    expect(state.audits[0]).toMatchObject({ action: 'admin.whatsapp_test_sent', after: { to: '******3210', ok: false } });
  });

  it('sends hello_world with the saved credentials and returns the wamid', async () => {
    state.row = { id: 'row-1', metaWaEnabled: true, metaWaPhoneNumberId: '1098765432', metaWaAccessTokenEncrypted: 'enc(EAAG-token-abcdefghij)', metaWaTemplates: [] };
    const r = await service.sendTest({ to: '9876543210', templateName: 'hello_world', languageCode: 'en_US' }, 'admin-1', 'SUPER_ADMIN');
    expect(r).toEqual({ ok: true, messageId: 'wamid.T1' });
    expect(state.sendCalls[0]).toMatchObject({ to: '9876543210', templateName: 'hello_world', languageCode: 'en_US' });
  });

  it('passes the sandbox allow-list error through as ok:false', async () => {
    state.row = { id: 'row-1', metaWaEnabled: true, metaWaPhoneNumberId: '1098765432', metaWaAccessTokenEncrypted: 'enc(EAAG-token-abcdefghij)', metaWaTemplates: [] };
    state.sendResult = { error: 'Meta WhatsApp error 131030: Recipient phone number is not in the allowed list. While the Meta app is in sandbox/test mode...', code: 131030 };
    const r = await service.sendTest({ to: '9876543210', templateName: 'hello_world', languageCode: 'en_US' }, 'admin-1', 'SUPER_ADMIN');
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/allowed list.*sandbox/);
  });
});

describe('templates', () => {
  it('stores the mapping, audits before/after and invalidates the cache', async () => {
    state.row = { id: 'row-1', metaWaEnabled: true, metaWaTemplates: [] };
    const view = await service.updateTemplates({ templates: [{ eventKey: 'CAMPAIGN', templateName: 'gym_update', languageCode: 'en', bodyParams: ['gymName', 'message'], headerParams: [] }] }, 'admin-1', 'SUPER_ADMIN');
    expect(view.templates).toHaveLength(1);
    expect(view.events.some((e) => e.key === 'CAMPAIGN')).toBe(true);
    expect(state.invalidations).toBe(1);
    expect(state.audits[0]!.action).toBe('admin.whatsapp_templates_updated');
  });

  it('believes Meta, not the checkbox, about the logo header', async () => {
    const save = async (inMeta: unknown, logoHeader: boolean) => {
      state.inMeta = inMeta;
      state.row = { id: 'row-1', metaWaEnabled: true, metaWaTemplates: [] };
      const view = await service.updateTemplates({ templates: [{ eventKey: 'CAMPAIGN', templateName: 'gym_update', languageCode: 'en', bodyParams: ['gymName'], headerParams: [], logoHeader }] }, 'admin-1', 'SUPER_ADMIN');
      return Boolean(view.templates[0]!.logoHeader);
    };
    const found = (imageHeader: boolean) => ({ status: 'APPROVED', variableCount: 1, imageHeader });
    expect(await save(found(true), false)).toBe(true);
    expect(await save(found(false), true)).toBe(false);
    expect(await save('UNKNOWN', true)).toBe(true);
    await expect(save(null, false)).rejects.toThrow(/no template named/);
    await expect(save({ ...found(true), status: 'PENDING' }, true)).rejects.toThrow(/not approved/);
    await expect(save({ ...found(true), variableCount: 3 }, true)).rejects.toThrow(/same text/);
    state.inMeta = 'UNKNOWN';
  });
});

describe('usage', () => {
  it('aggregates per tenant: sent includes delivered/read, failed and skipped are separate', () => {
    const { rows, totals } = aggregateWhatsAppUsage(
      [
        { tenantId: 't1', status: 'SENT', providerStatus: null, _count: { _all: 2 } },
        { tenantId: 't1', status: 'SENT', providerStatus: 'delivered', _count: { _all: 3 } },
        { tenantId: 't1', status: 'SENT', providerStatus: 'read', _count: { _all: 4 } },
        { tenantId: 't1', status: 'FAILED', providerStatus: 'failed', _count: { _all: 1 } },
        { tenantId: 't2', status: 'SKIPPED_DISABLED', providerStatus: null, _count: { _all: 5 } },
        { tenantId: 't2', status: 'SKIPPED_QUOTA', providerStatus: null, _count: { _all: 1 } },
      ],
      new Map([['t1', 'Iron Paradise'], ['t2', 'Zen Fitness']]),
    );
    expect(rows[0]).toEqual({ tenantId: 't1', tenantName: 'Iron Paradise', sent: 9, delivered: 7, read: 4, failed: 1, skipped: 0, total: 10 });
    expect(rows[1]).toMatchObject({ tenantName: 'Zen Fitness', skipped: 6, total: 6 });
    expect(totals).toEqual({ sent: 9, delivered: 7, read: 4, failed: 1, skipped: 6, total: 16 });
  });

  it('queries the WhatsApp channel for exactly the requested UTC month', async () => {
    state.groups = [{ tenantId: 't1', status: 'SENT', providerStatus: 'read', _count: { _all: 1 } }];
    const view = await service.usage('2026-11');
    expect(view.month).toBe('2026-11');
    expect(state.groupByArgs).toMatchObject({ where: { channel: 'WHATSAPP', createdAt: { gte: new Date('2026-11-01T00:00:00Z'), lt: new Date('2026-12-01T00:00:00Z') } } });
    expect(view.rows[0]).toMatchObject({ tenantName: 'Iron Paradise', read: 1 });
    expect((await service.usage()).month).toBe('2026-12');
  });
});
