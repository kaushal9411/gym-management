import { afterEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ config: null as Record<string, unknown> | null }));

vi.mock('../../core/logging/logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock('../../modules/admin-notification-settings/services/platform-notification-credential.service', () => ({
  platformNotificationCredentialService: {
    resolveMessagingConfig: async () => {
      if (!state.config) throw new Error('Kaleyra is not configured.');
      return state.config;
    },
  },
}));

import { kaleyraClient } from './kaleyra.client';

afterEach(() => {
  vi.unstubAllGlobals();
  state.config = null;
});

describe('kaleyraClient (SMS only — unchanged by the WhatsApp move to Meta)', () => {
  it('no longer exposes a WhatsApp sender', () => {
    expect((kaleyraClient as unknown as Record<string, unknown>).sendWhatsApp).toBeUndefined();
  });

  it('returns a not-configured error without calling Kaleyra', async () => {
    const fetchFn = vi.fn();
    vi.stubGlobal('fetch', fetchFn);
    expect(await kaleyraClient.sendSms({ to: '+919876543210', body: 'hi' })).toEqual({ error: 'Kaleyra is not configured.' });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('posts SMS to /v1/{sid}/sms/json with the api-key header', async () => {
    state.config = { sid: 'SID1', apiKey: 'key-1', apiDomain: 'api.in.kaleyra.io', smsSenderId: 'FITCLD' };
    const fetchFn = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify({ sms: [{ message_id: 'k-1' }] }), { status: 200 }));
    vi.stubGlobal('fetch', fetchFn);
    expect(await kaleyraClient.sendSms({ to: '+919876543210', body: 'hi' })).toEqual({ messageId: 'k-1' });
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toBe('https://api.in.kaleyra.io/v1/SID1/sms/json');
    expect(JSON.parse(init.body as string)).toEqual({ sms: [{ to: '919876543210', from: 'FITCLD', body: 'hi' }] });
  });
});
