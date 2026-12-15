import { createHmac } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { extractStatusUpdates, nextDeliveryState, verifyWebhookChallenge, verifyWebhookSignature } from './whatsapp-webhook.util';

describe('verifyWebhookChallenge', () => {
  const q = (over: Record<string, unknown> = {}) => ({ 'hub.mode': 'subscribe', 'hub.verify_token': 'fc_wa_tok', 'hub.challenge': '1158201444', ...over });
  it('echoes the challenge for subscribe + matching token', () => {
    expect(verifyWebhookChallenge(q(), 'fc_wa_tok')).toBe('1158201444');
  });
  it('refuses a wrong token, wrong mode or no configured token', () => {
    expect(verifyWebhookChallenge(q({ 'hub.verify_token': 'nope' }), 'fc_wa_tok')).toBeNull();
    expect(verifyWebhookChallenge(q({ 'hub.mode': 'unsubscribe' }), 'fc_wa_tok')).toBeNull();
    expect(verifyWebhookChallenge(q(), null)).toBeNull();
  });
});

describe('verifyWebhookSignature', () => {
  const raw = Buffer.from('{"object":"whatsapp_business_account"}');
  const sig = `sha256=${createHmac('sha256', 'app-secret').update(raw).digest('hex')}`;
  it('accepts the HMAC-SHA256 of the raw body', () => {
    expect(verifyWebhookSignature(raw, sig, 'app-secret')).toBe(true);
  });
  it('rejects a wrong secret, a tampered body, a missing header or no secret', () => {
    expect(verifyWebhookSignature(raw, sig, 'other')).toBe(false);
    expect(verifyWebhookSignature(Buffer.from('{"object":"x"}'), sig, 'app-secret')).toBe(false);
    expect(verifyWebhookSignature(raw, undefined, 'app-secret')).toBe(false);
    expect(verifyWebhookSignature(raw, sig, null)).toBe(false);
  });
});

describe('extractStatusUpdates', () => {
  it('reads statuses (with tenant + error) and ignores inbound messages / unknown fields', () => {
    const body = {
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                statuses: [
                  { id: 'wamid.1', status: 'delivered', timestamp: '1765700000', biz_opaque_callback_data: '11111111-2222-3333-4444-555555555555' },
                  { id: 'wamid.2', status: 'failed', timestamp: '1765700001', errors: [{ code: 131026, title: 'Message undeliverable' }] },
                  { id: 'wamid.3', status: 'deleted' },
                ],
                messages: [{ id: 'inbound', text: { body: 'hi' } }],
              },
            },
            { field: 'account_update', value: {} },
          ],
        },
      ],
    };
    const updates = extractStatusUpdates(body);
    expect(updates).toHaveLength(2);
    expect(updates[0]).toMatchObject({ wamid: 'wamid.1', status: 'delivered', tenantId: '11111111-2222-3333-4444-555555555555', at: new Date(1765700000 * 1000) });
    expect(updates[1]).toMatchObject({ wamid: 'wamid.2', status: 'failed', tenantId: null, errorCode: 131026, errorTitle: 'Message undeliverable' });
    expect(extractStatusUpdates({})).toEqual([]);
  });
});

describe('nextDeliveryState', () => {
  const at = new Date();
  it('moves forward only (read before delivered is not downgraded)', () => {
    expect(nextDeliveryState({ status: 'SENT', providerStatus: null }, { status: 'sent', at })).toMatchObject({ providerStatus: 'sent' });
    expect(nextDeliveryState({ status: 'SENT', providerStatus: 'read' }, { status: 'delivered', at })).toBeNull();
    expect(nextDeliveryState({ status: 'SENT', providerStatus: 'delivered' }, { status: 'read', at })).toMatchObject({ providerStatus: 'read' });
  });
  it('a failure flips the row to FAILED with the Meta code/title', () => {
    expect(nextDeliveryState({ status: 'SENT', providerStatus: 'sent' }, { status: 'failed', at, errorCode: 131026, errorTitle: 'Message undeliverable' })).toEqual({
      status: 'FAILED',
      providerStatus: 'failed',
      providerStatusAt: at,
      errorMessage: 'Meta WhatsApp error 131026: Message undeliverable',
    });
    expect(nextDeliveryState({ status: 'SENT', providerStatus: 'delivered' }, { status: 'failed', at })).toBeNull();
  });
});
