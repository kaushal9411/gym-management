const CHANNEL_LABEL: Record<string, string> = { EMAIL: 'Email', SMS: 'SMS', WHATSAPP: 'WhatsApp', PUSH: 'Push', IN_APP: 'In-app' };

export function channelLabel(channel: string): string {
  return CHANNEL_LABEL[channel] ?? channel;
}

/**
 * Turns a provider / transport error into one sentence a gym owner can act on. Never returns more than 400
 * characters and never includes anything but the error text itself (no addresses or phone numbers are added).
 */
export function humanizeDeliveryError(channel: string, raw: string | undefined | null): string {
  const text = (raw ?? '').trim();
  let message: string;
  if (/Kaleyra is not configured|WhatsApp is not configured/i.test(text)) {
    message = `The platform has not set up the ${channelLabel(channel)} provider yet, so this could not be sent.`;
  } else if (/No Kaleyra SMS sender id/i.test(text)) {
    message = 'The platform has no SMS sender ID configured yet, so this could not be sent.';
  } else if (/WhatsApp sending is switched off/i.test(text)) {
    message = 'The platform has switched WhatsApp sending off, so this could not be sent.';
  } else if (/No WhatsApp template configured/i.test(text)) {
    message = 'No WhatsApp template is set up for this message type yet, so the WhatsApp copy was skipped.';
  } else if (!text) {
    message = `${channelLabel(channel)} delivery failed.`;
  } else {
    message = `${channelLabel(channel)} delivery failed: ${text.replace(/\s+/g, ' ')}`;
  }
  return message.length > 400 ? `${message.slice(0, 397)}...` : message;
}
