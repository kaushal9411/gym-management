import { env } from '../../config/env';

/** Served by `app.ts` at `/brand`. */
const FALLBACK_PATH = '/brand/whatsapp-header.png';

/**
 * The picture for a template's IMAGE header. Meta downloads it on every send and refuses the message when it cannot, so
 * a gym without a logo - or with one Meta cannot use (WEBP / GIF, plain http, a local address) - gets the platform's
 * default picture instead of a failed message.
 */
export function whatsAppLogoUrl(logoUrl: string | null | undefined): string {
  if (logoUrl && /^https:\/\/(?!localhost|127\.)\S+\.(png|jpe?g)(\?\S*)?$/i.test(logoUrl)) return logoUrl;
  return `${env.publicUrl.replace(/\/+$/, '')}${FALLBACK_PATH}`;
}
