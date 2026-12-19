import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../core/logging/logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock('../../modules/admin-notification-settings/services/whatsapp-config.service', () => ({
  resolveWhatsAppConfig: vi.fn(),
  isConfigComplete: (c: { enabled: boolean; phoneNumberId: string | null; accessToken: string | null }) => c.enabled && Boolean(c.phoneNumberId && c.accessToken),
}));

import { logger } from '../../core/logging/logger';
import type { WhatsAppConfig } from '../../modules/admin-notification-settings/services/whatsapp-config.service';

import { MetaWhatsAppClient, MetaWhatsAppTransientError, WHATSAPP_NOT_CONFIGURED } from './meta-whatsapp.client';

const config = (over: Partial<WhatsAppConfig> = {}): WhatsAppConfig => ({
  enabled: true,
  phoneNumberId: '1098765432',
  wabaId: null,
  accessToken: 'EAAG-secret-token-9999',
  appSecret: null,
  verifyToken: null,
  graphVersion: 'v25.0',
  templates: [],
  source: 'database',
  ...over,
});

function mockFetch(status: number, body: unknown) {
  const fn = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
  vi.stubGlobal('fetch', fn);
  return fn;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('MetaWhatsAppClient.sendTemplate', () => {
  it('POSTs the template to graph.facebook.com/{version}/{phoneNumberId}/messages with a Bearer token and digits-only E.164', async () => {
    const fetchFn = mockFetch(200, { messaging_product: 'whatsapp', messages: [{ id: 'wamid.ABC123' }] });
    const client = new MetaWhatsAppClient(async () => config());
    const result = await client.sendTemplate({ to: '+91 98765 43210', templateName: 'plan_expiring', languageCode: 'en', bodyParams: ['Asha', 'Iron'], headerParams: ['Iron'], callbackData: 'tenant-1' });

    expect(result).toEqual({ messageId: 'wamid.ABC123' });
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toBe('https://graph.facebook.com/v25.0/1098765432/messages');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer EAAG-secret-token-9999');
    expect(JSON.parse(init.body as string)).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '919876543210',
      type: 'template',
      template: {
        name: 'plan_expiring',
        language: { code: 'en' },
        components: [
          { type: 'header', parameters: [{ type: 'text', text: 'Iron' }] },
          { type: 'body', parameters: [{ type: 'text', text: 'Asha' }, { type: 'text', text: 'Iron' }] },
        ],
      },
      biz_opaque_callback_data: 'tenant-1',
    });
  });

  it('omits components for a parameterless template like hello_world and prefixes 91 to a 10-digit number', async () => {
    const fetchFn = mockFetch(200, { messages: [{ id: 'wamid.X' }] });
    await new MetaWhatsAppClient(async () => config()).sendTemplate({ to: '9876543210', templateName: 'hello_world', languageCode: 'en_US' });
    const body = JSON.parse(fetchFn.mock.calls[0]![1].body as string);
    expect(body.to).toBe('919876543210');
    expect(body.template).toEqual({ name: 'hello_world', language: { code: 'en_US' } });
  });

  it('returns a "not configured" error without calling Meta', async () => {
    const fetchFn = mockFetch(200, {});
    const result = await new MetaWhatsAppClient(async () => config({ accessToken: null })).sendTemplate({ to: '9876543210', templateName: 'hello_world', languageCode: 'en_US' });
    expect(result).toEqual({ error: WHATSAPP_NOT_CONFIGURED });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('maps the sandbox "recipient not in allowed list" error (131030) to a friendly, non-retryable message', async () => {
    mockFetch(400, { error: { message: '(#131030) Recipient phone number not in allowed list', code: 131030 } });
    const result = await new MetaWhatsAppClient(async () => config()).sendTemplate({ to: '9876543210', templateName: 'hello_world', languageCode: 'en_US' });
    expect(result).toMatchObject({ code: 131030 });
    expect('error' in result && result.error).toMatch(/not in the allowed list.*sandbox/i);
  });

  it('maps an expired token (190) and a missing template (132001)', async () => {
    mockFetch(401, { error: { message: 'Error validating access token', code: 190 } });
    const a = await new MetaWhatsAppClient(async () => config()).sendTemplate({ to: '9876543210', templateName: 'x', languageCode: 'en' });
    expect('error' in a && a.error).toMatch(/access token is invalid or has expired/);
    mockFetch(404, { error: { message: 'Template name does not exist', code: 132001 } });
    const b = await new MetaWhatsAppClient(async () => config()).sendTemplate({ to: '9876543210', templateName: 'x', languageCode: 'en' });
    expect('error' in b && b.error).toMatch(/132001.*not approved/);
  });

  it('throws a transient error for rate limits / 5xx so the queue retries', async () => {
    mockFetch(429, { error: { message: 'Rate limit hit', code: 130429 } });
    await expect(new MetaWhatsAppClient(async () => config()).sendTemplate({ to: '9876543210', templateName: 'x', languageCode: 'en' })).rejects.toBeInstanceOf(MetaWhatsAppTransientError);
    mockFetch(503, {});
    await expect(new MetaWhatsAppClient(async () => config()).sendTemplate({ to: '9876543210', templateName: 'x', languageCode: 'en' })).rejects.toBeInstanceOf(MetaWhatsAppTransientError);
  });

  it('turns a timeout into a transient error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      const err = new Error('The operation was aborted due to timeout');
      err.name = 'TimeoutError';
      throw err;
    }));
    await expect(new MetaWhatsAppClient(async () => config()).sendTemplate({ to: '9876543210', templateName: 'x', languageCode: 'en' })).rejects.toThrow(/timed out/);
  });

  it('never logs the access token or the full phone number', async () => {
    mockFetch(400, { error: { message: 'bad', code: 131030 } });
    await new MetaWhatsAppClient(async () => config()).sendTemplate({ to: '9876543210', templateName: 'x', languageCode: 'en' });
    const logged = JSON.stringify(vi.mocked(logger.warn).mock.calls);
    expect(logged).not.toContain('EAAG-secret-token-9999');
    expect(logged).not.toContain('9876543210');
  });

  it('sends the logo as an image header', async () => {
    const fetchFn = mockFetch(200, { messages: [{ id: 'wamid.L' }] });
    await new MetaWhatsAppClient(async () => config()).sendTemplate({ to: '9876543210', templateName: 'x', languageCode: 'en', bodyParams: ['Asha'], headerImageUrl: 'https://cdn.test/logo.png' });
    expect(JSON.parse(fetchFn.mock.calls[0]![1].body as string).template.components).toEqual([
      { type: 'header', parameters: [{ type: 'image', image: { link: 'https://cdn.test/logo.png' } }] },
      { type: 'body', parameters: [{ type: 'text', text: 'Asha' }] },
    ]);
  });

  it('sendText sends free text (24-hour window only)', async () => {
    const fetchFn = mockFetch(200, { messages: [{ id: 'wamid.T' }] });
    await new MetaWhatsAppClient(async () => config()).sendText({ to: '9876543210', body: 'Hi' });
    expect(JSON.parse(fetchFn.mock.calls[0]![1].body as string)).toMatchObject({ type: 'text', text: { preview_url: false, body: 'Hi' } });
  });
});

describe('findTemplate', () => {
  const config = { enabled: true, wabaId: '999', accessToken: 'tok', graphVersion: 'v25.0' } as never;
  const reply = (status: number, body: unknown) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })));
  const body = (text: string) => [{ type: 'BODY', text }];

  it('reads status and variable count of the exact name and language', async () => {
    reply(200, {
      data: [
        { name: 'welcome_gym_2', status: 'REJECTED', language: 'en', components: body('x') },
        { name: 'welcome_gym', status: 'APPROVED', language: 'hi', components: body('x') },
        { name: 'welcome_gym', status: 'PENDING', language: 'en', components: body('Hi {{1}}, welcome to {{2}} now') },
      ],
    });
    expect(await new MetaWhatsAppClient().findTemplate('welcome_gym', 'en', config)).toEqual({ status: 'PENDING', variableCount: 2, imageHeader: false });
    expect(await new MetaWhatsAppClient().findTemplate('other', 'en', config)).toBeNull();
    vi.unstubAllGlobals();
  });

  it('sees an image header', async () => {
    reply(200, { data: [{ name: 'a', status: 'APPROVED', language: 'en', components: [{ type: 'HEADER', format: 'IMAGE' }, ...body('Hi {{1}} there')] }] });
    expect(await new MetaWhatsAppClient().findTemplate('a', 'en', config)).toMatchObject({ imageHeader: true, variableCount: 1 });
    vi.unstubAllGlobals();
  });

  it('is UNKNOWN when Meta cannot be asked', async () => {
    reply(403, { error: { code: 200 } });
    expect(await new MetaWhatsAppClient().findTemplate('welcome_gym', 'en', config)).toBe('UNKNOWN');
    expect(await new MetaWhatsAppClient().findTemplate('welcome_gym', 'en', { wabaId: null } as never)).toBe('UNKNOWN');
    vi.unstubAllGlobals();
  });
});
