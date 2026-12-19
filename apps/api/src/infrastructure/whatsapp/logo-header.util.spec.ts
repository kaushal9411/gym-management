import { describe, expect, it, vi } from 'vitest';

vi.mock('../../config/env', () => ({ env: { publicUrl: 'https://api.test/' } }));

import { whatsAppLogoUrl } from './logo-header.util';

describe('whatsAppLogoUrl', () => {
  it('uses a public PNG / JPG logo', () => {
    for (const url of ['https://cdn.test/a/logo.png', 'https://cdn.test/logo.JPG?v=2']) expect(whatsAppLogoUrl(url)).toBe(url);
  });
  it.each([undefined, null, '', 'http://cdn.test/logo.png', 'https://localhost:4000/logo.png', 'https://cdn.test/logo.webp', 'data:image/png;base64,AAAA'])('falls back to the default picture for %s', (url) => {
    expect(whatsAppLogoUrl(url)).toBe('https://api.test/brand/whatsapp-header.png');
  });
});
