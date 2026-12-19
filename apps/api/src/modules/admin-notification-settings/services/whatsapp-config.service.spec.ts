import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  own: null as Record<string, unknown> | null,
  reads: 0,
  env: { phoneNumberId: undefined as string | undefined, wabaId: undefined as string | undefined, accessToken: undefined as string | undefined, appSecret: undefined as string | undefined, verifyToken: undefined as string | undefined, graphVersion: undefined as string | undefined },
}));

vi.mock('../../../config/env', () => ({ env: { metaWhatsApp: state.env } }));
vi.mock('../../../core/logging/logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock('../../../infrastructure/database/prisma', () => ({
  prisma: {
    platformNotificationCredential: {
      findFirst: async () => {
        state.reads += 1;
        return state.row;
      },
    },
  },
}));
vi.mock('../../../infrastructure/database/tenant-scoped-client', () => ({
  getTenantScopedClient: (tenantId: string) => ({
    tenantWhatsAppTemplate: {
      findFirst: async ({ where }: { where: { eventKey: string; status: string } }) =>
        state.own && tenantId === 'gym-1' && where.status === 'APPROVED' && state.own.eventKey === where.eventKey ? state.own : null,
    },
  }),
}));
vi.mock('../../../core/security/encryption.util', () => ({
  decryptSecret: (stored: string) => {
    if (stored === 'corrupt') throw new Error('bad key');
    return stored.replace(/^enc\(/, '').replace(/\)$/, '');
  },
}));

import {
  DEFAULT_GRAPH_API_VERSION,
  findWhatsAppTemplate,
  invalidateWhatsAppConfigCache,
  isWhatsAppConfigured,
  resolveWhatsAppConfig,
  resolveWhatsAppConfigFromRow,
} from './whatsapp-config.service';

const row = (over: Record<string, unknown> = {}) => ({
  metaWaEnabled: true,
  metaWaPhoneNumberId: '1234567890',
  metaWaWabaId: '99887766',
  metaWaAccessTokenEncrypted: 'enc(EAAG-db-token-abcd)',
  metaWaAppSecretEncrypted: 'enc(db-app-secret-123456)',
  metaWaVerifyToken: 'fc_wa_verify',
  metaWaGraphVersion: null,
  metaWaTemplates: [],
  ...over,
});

describe('resolveWhatsAppConfigFromRow', () => {
  beforeEach(() => {
    Object.assign(state.env, { phoneNumberId: undefined, wabaId: undefined, accessToken: undefined, appSecret: undefined, verifyToken: undefined, graphVersion: undefined });
  });

  it('uses the saved row first and the default Graph version', () => {
    state.env.phoneNumberId = '555';
    state.env.accessToken = 'env-token';
    const c = resolveWhatsAppConfigFromRow(row());
    expect(c).toMatchObject({ phoneNumberId: '1234567890', accessToken: 'EAAG-db-token-abcd', appSecret: 'db-app-secret-123456', source: 'database', graphVersion: DEFAULT_GRAPH_API_VERSION });
    expect(DEFAULT_GRAPH_API_VERSION).toBe('v25.0');
  });

  it('falls back to the environment field by field', () => {
    Object.assign(state.env, { phoneNumberId: '555', accessToken: 'env-token-xyz', appSecret: 'env-secret', verifyToken: 'env-verify', graphVersion: 'v24.0' });
    const c = resolveWhatsAppConfigFromRow(null);
    expect(c).toMatchObject({ enabled: true, phoneNumberId: '555', accessToken: 'env-token-xyz', appSecret: 'env-secret', verifyToken: 'env-verify', graphVersion: 'v24.0', source: 'environment' });
    const mixed = resolveWhatsAppConfigFromRow(row({ metaWaAccessTokenEncrypted: null }));
    expect(mixed).toMatchObject({ phoneNumberId: '1234567890', accessToken: 'env-token-xyz', source: 'mixed' });
  });

  it('reports none when nothing is configured, and a disabled row switches WhatsApp off', () => {
    expect(resolveWhatsAppConfigFromRow(null).source).toBe('none');
    expect(resolveWhatsAppConfigFromRow(row({ metaWaEnabled: false })).enabled).toBe(false);
  });

  it('treats an undecryptable secret as missing instead of throwing', () => {
    state.env.accessToken = 'env-token';
    expect(resolveWhatsAppConfigFromRow(row({ metaWaAccessTokenEncrypted: 'corrupt' })).accessToken).toBe('env-token');
  });

  it('drops malformed template rows', () => {
    const c = resolveWhatsAppConfigFromRow(row({ metaWaTemplates: [{ eventKey: 'CAMPAIGN', templateName: 'gym_update', languageCode: 'en', bodyParams: ['gymName', 'message'] }, { nope: true }, 'x'] }));
    expect(c.templates).toEqual([{ eventKey: 'CAMPAIGN', templateName: 'gym_update', languageCode: 'en', bodyParams: ['gymName', 'message'], headerParams: [] }]);
  });
});

describe('resolveWhatsAppConfig cache', () => {
  beforeEach(() => {
    invalidateWhatsAppConfigCache();
    state.reads = 0;
    state.row = row();
  });

  it('caches reads until invalidated (every admin save invalidates)', async () => {
    await resolveWhatsAppConfig();
    await resolveWhatsAppConfig();
    expect(state.reads).toBe(1);
    state.row = row({ metaWaPhoneNumberId: '42424242' });
    expect((await resolveWhatsAppConfig()).phoneNumberId).toBe('1234567890');
    invalidateWhatsAppConfigCache();
    expect((await resolveWhatsAppConfig()).phoneNumberId).toBe('42424242');
    expect(state.reads).toBe(2);
  });

  it('isWhatsAppConfigured needs enabled + phone number id + token', async () => {
    expect(await isWhatsAppConfigured()).toBe(true);
    state.row = row({ metaWaEnabled: false });
    invalidateWhatsAppConfigCache();
    expect(await isWhatsAppConfigured()).toBe(false);
    state.row = row({ metaWaAccessTokenEncrypted: null });
    invalidateWhatsAppConfigCache();
    expect(await isWhatsAppConfigured()).toBe(false);
  });

  it('findWhatsAppTemplate returns null for an unmapped event', async () => {
    state.row = row({ metaWaTemplates: [{ eventKey: 'PAYMENT_SUCCESS', templateName: 'receipt', languageCode: 'en', bodyParams: ['gymName'] }] });
    expect((await findWhatsAppTemplate('gym-1', 'PAYMENT_SUCCESS'))?.templateName).toBe('receipt');
    expect(await findWhatsAppTemplate('gym-1', 'CAMPAIGN')).toBeNull();
  });

  it("a gym's own approved template wins for that gym only", async () => {
    state.row = row({ metaWaTemplates: [{ eventKey: 'PAYMENT_SUCCESS', templateName: 'receipt', languageCode: 'en', bodyParams: ['gymName'] }] });
    state.own = { eventKey: 'PAYMENT_SUCCESS', templateName: 'receipt_gym1', languageCode: 'en', bodyText: 'Hi {{memberName}}, paid at {{gymName}}. Bye {{memberName}} now' };
    expect(await findWhatsAppTemplate('gym-1', 'PAYMENT_SUCCESS')).toMatchObject({ templateName: 'receipt_gym1', bodyParams: ['memberName', 'gymName', 'memberName'] });
    expect((await findWhatsAppTemplate('gym-2', 'PAYMENT_SUCCESS'))?.templateName).toBe('receipt');
    state.own = null;
  });
});
