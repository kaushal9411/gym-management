import { describe, expect, it } from 'vitest';

import { humanizeDeliveryError } from './delivery-error.util';

describe('humanizeDeliveryError', () => {
  it('translates the provider-not-configured cases into plain language', () => {
    expect(humanizeDeliveryError('SMS', 'Kaleyra is not configured.')).toMatch(/has not set up the SMS provider/);
    expect(humanizeDeliveryError('SMS', 'No Kaleyra SMS sender id is configured.')).toMatch(/SMS sender ID/);
    expect(humanizeDeliveryError('WHATSAPP', 'WhatsApp is not configured.')).toMatch(/has not set up the WhatsApp provider/);
    expect(humanizeDeliveryError('WHATSAPP', 'WhatsApp sending is switched off by the platform.')).toMatch(/switched WhatsApp sending off/);
  });

  it('explains a skipped WhatsApp copy when no template is mapped', () => {
    expect(humanizeDeliveryError('WHATSAPP', 'No WhatsApp template configured for this message.')).toMatch(/No WhatsApp template/);
  });

  it('passes a provider rejection through, prefixed with the channel', () => {
    expect(humanizeDeliveryError('SMS', 'Kaleyra SMS request failed: 400 invalid number')).toBe('SMS delivery failed: Kaleyra SMS request failed: 400 invalid number');
    expect(humanizeDeliveryError('WHATSAPP', 'Meta WhatsApp error 131030: Recipient phone number is not in the allowed list.')).toMatch(/^WhatsApp delivery failed: Meta WhatsApp error 131030/);
  });

  it('never returns more than 400 characters and handles empty input', () => {
    expect(humanizeDeliveryError('EMAIL', 'x'.repeat(2000)).length).toBeLessThanOrEqual(400);
    expect(humanizeDeliveryError('EMAIL', '')).toBe('Email delivery failed.');
  });
});
