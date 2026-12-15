import { createHmac } from 'node:crypto';

import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const TENANT = '11111111-2222-3333-4444-555555555555';

const state = vi.hoisted(() => ({
  config: { verifyToken: 'fc_wa_tok' as string | null, appSecret: 'app-secret-123' as string | null },
  rows: [] as Array<{ id: string; tenantId: string; status: string; providerStatus: string | null; providerRef: string }>,
  scopedLookups: [] as string[],
  rawLookups: 0,
  updates: [] as Array<{ tenant: string; id: string; data: Record<string, unknown> }>,
}));

vi.mock('../../../core/logging/logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock('../../admin-notification-settings/services/whatsapp-config.service', () => ({ loadWhatsAppConfig: async () => state.config }));
vi.mock('../../../infrastructure/database/prisma', () => ({
  prisma: {
    notificationDeliveryLog: {
      findFirst: async ({ where }: { where: { providerRef: string } }) => {
        state.rawLookups += 1;
        return state.rows.find((r) => r.providerRef === where.providerRef) ?? null;
      },
    },
  },
}));
vi.mock('../../../infrastructure/database/tenant-scoped-client', () => ({
  getTenantScopedClient: (tenant: string) => ({
    notificationDeliveryLog: {
      findFirst: async ({ where }: { where: { providerRef: string; tenantId: string } }) => {
        state.scopedLookups.push(tenant);
        return state.rows.find((r) => r.providerRef === where.providerRef && r.tenantId === tenant) ?? null;
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        state.updates.push({ tenant, id: where.id, data });
        return {};
      },
    },
  }),
}));

import { errorHandlerMiddleware } from '../../../core/middleware/error-handler.middleware';
import { whatsappWebhookRouter } from '../routes/whatsapp-webhook.routes';

function app() {
  const a = express();
  a.use(express.json({ verify: (req, _res, buf) => { (req as express.Request).rawBody = buf; } }));
  a.use('/webhook/whatsapp', whatsappWebhookRouter);
  a.use(errorHandlerMiddleware);
  return a;
}

const sign = (raw: string, secret = 'app-secret-123') => `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;

const statusBody = (statuses: unknown[]) => JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: 'WABA', changes: [{ field: 'messages', value: { statuses } }] }] });

beforeEach(() => {
  state.config = { verifyToken: 'fc_wa_tok', appSecret: 'app-secret-123' };
  state.rows = [
    { id: 'log-1', tenantId: TENANT, status: 'SENT', providerStatus: null, providerRef: 'wamid.ONE' },
    { id: 'log-2', tenantId: 'other-tenant', status: 'SENT', providerStatus: 'sent', providerRef: 'wamid.TWO' },
  ];
  state.scopedLookups = [];
  state.rawLookups = 0;
  state.updates = [];
});

describe('GET /webhook/whatsapp (verification)', () => {
  it('echoes hub.challenge as text/plain for the right token', async () => {
    const res = await request(app()).get('/webhook/whatsapp').query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'fc_wa_tok', 'hub.challenge': '987654' });
    expect(res.status).toBe(200);
    expect(res.text).toBe('987654');
  });

  it('403s for a wrong token or when none is configured', async () => {
    expect((await request(app()).get('/webhook/whatsapp').query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'bad', 'hub.challenge': '1' })).status).toBe(403);
    state.config.verifyToken = null;
    expect((await request(app()).get('/webhook/whatsapp').query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'fc_wa_tok', 'hub.challenge': '1' })).status).toBe(403);
  });
});

describe('POST /webhook/whatsapp (status updates)', () => {
  it('401s on a bad signature and changes nothing', async () => {
    const raw = statusBody([{ id: 'wamid.ONE', status: 'delivered', timestamp: '1765700000' }]);
    const res = await request(app()).post('/webhook/whatsapp').set('content-type', 'application/json').set('x-hub-signature-256', sign(raw, 'wrong')).send(raw);
    expect(res.status).toBe(401);
    expect(state.updates).toEqual([]);
  });

  it('401s when no app secret is configured', async () => {
    state.config.appSecret = null;
    const raw = statusBody([]);
    expect((await request(app()).post('/webhook/whatsapp').set('content-type', 'application/json').set('x-hub-signature-256', sign(raw)).send(raw)).status).toBe(401);
  });

  it('updates the Message Log row matched by wamid — tenant-scoped via biz_opaque_callback_data', async () => {
    const raw = statusBody([{ id: 'wamid.ONE', status: 'delivered', timestamp: '1765700000', biz_opaque_callback_data: TENANT }]);
    const res = await request(app()).post('/webhook/whatsapp').set('content-type', 'application/json').set('x-hub-signature-256', sign(raw)).send(raw);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ received: true, statuses: 1, applied: 1 });
    expect(state.scopedLookups).toEqual([TENANT]);
    expect(state.rawLookups).toBe(0);
    expect(state.updates).toEqual([{ tenant: TENANT, id: 'log-1', data: { providerStatus: 'delivered', providerStatusAt: new Date(1765700000 * 1000) } }]);
  });

  it('a failed status marks the row FAILED with the Meta error; unknown wamids are ignored but still 200', async () => {
    const raw = statusBody([
      { id: 'wamid.TWO', status: 'failed', timestamp: '1765700001', errors: [{ code: 131026, title: 'Message undeliverable' }] },
      { id: 'wamid.UNKNOWN', status: 'read', timestamp: '1765700002' },
    ]);
    const res = await request(app()).post('/webhook/whatsapp').set('content-type', 'application/json').set('x-hub-signature-256', sign(raw)).send(raw);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ received: true, statuses: 2, applied: 1 });
    expect(state.updates[0]).toMatchObject({ tenant: 'other-tenant', id: 'log-2', data: { status: 'FAILED', providerStatus: 'failed', errorMessage: 'Meta WhatsApp error 131026: Message undeliverable' } });
  });

  it('acknowledges non-status events with 200', async () => {
    const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { messages: [{ id: 'in' }] } }] }] });
    const res = await request(app()).post('/webhook/whatsapp').set('content-type', 'application/json').set('x-hub-signature-256', sign(raw)).send(raw);
    expect(res.status).toBe(200);
    expect(res.body.data.statuses).toBe(0);
  });
});
