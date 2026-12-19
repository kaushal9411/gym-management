import { logger } from '../../core/logging/logger';
import { isConfigComplete, resolveWhatsAppConfig, type WhatsAppConfig } from '../../modules/admin-notification-settings/services/whatsapp-config.service';
import { maskPhoneDigits, toWhatsAppNumber } from '../../modules/admin-notification-settings/utils/whatsapp-template.util';

export interface WhatsAppSendSuccess {
  /** Meta's `wamid.*` — stored as the delivery log's `providerRef`, matched by the status webhook. */
  messageId: string;
}

/** A definite, non-retryable failure (not configured, bad number, rejected template, sandbox allow-list...). Never thrown. */
export interface WhatsAppSendFailure {
  error: string;
  code?: number;
}

export type WhatsAppSendResult = WhatsAppSendSuccess | WhatsAppSendFailure;

/** Thrown for TRANSIENT failures only (timeouts, network, 5xx, rate limits) so BullMQ retries the job. */
export class MetaWhatsAppTransientError extends Error {
  constructor(message: string, readonly code?: number) {
    super(message);
    this.name = 'MetaWhatsAppTransientError';
  }
}

export const WHATSAPP_NOT_CONFIGURED = 'WhatsApp is not configured.';
export const WHATSAPP_DISABLED = 'WhatsApp sending is switched off by the platform.';

const REQUEST_TIMEOUT_MS = 10_000;
const GRAPH_HOST = 'https://graph.facebook.com';

/** Meta error codes that are worth retrying (throttling / temporary outages). */
const RETRYABLE_CODES = new Set([1, 2, 4, 17, 341, 80007, 130429, 131000, 131016, 131056, 133004]);

/** Friendly text for the Meta error codes a platform admin / gym owner is most likely to hit. */
const FRIENDLY: Record<number, string> = {
  131030:
    'Recipient phone number is not in the allowed list. While the Meta app is in sandbox/test mode, only numbers added and verified under WhatsApp > API Setup > "To" (up to 5) can receive messages.',
  190: 'The WhatsApp access token is invalid or has expired. Generate a new one (use a permanent System User token in production).',
  10: 'The access token does not have the whatsapp_business_messaging permission for this phone number.',
  200: 'The access token does not have the whatsapp_business_messaging permission for this phone number.',
  100: 'Meta rejected a request parameter (check the phone number id, template name and language).',
  132000: 'The number of template variables does not match the approved template.',
  132001: 'The template does not exist in this language, or is not approved yet.',
  132005: 'The template text is too long after filling in the variables.',
  132007: 'The template content violates a WhatsApp policy.',
  132012: 'A template variable has the wrong format for the approved template.',
  131053: 'Meta could not download the logo image. It must be a PNG or JPG that opens without signing in.',
  132015: 'The template is paused because of low quality.',
  132016: 'The template has been disabled by Meta.',
  131008: 'A required template variable is missing.',
  131009: 'A parameter value is not valid.',
  131026: 'Message undeliverable - the number may not have WhatsApp, or has not accepted the latest WhatsApp terms.',
  131031: 'The WhatsApp Business Account is restricted or locked.',
  131042: 'There is a billing problem on the WhatsApp Business Account (no valid payment method).',
  131045: 'The sending phone number is not registered (certificate missing).',
  131047: 'More than 24 hours have passed since the recipient last replied - only an approved template can be sent.',
  131051: 'Unsupported message type.',
  133010: 'The sending phone number is not registered with the WhatsApp Cloud API.',
  368: 'The WhatsApp account is temporarily blocked for policy violations.',
};

interface MetaErrorBody {
  error?: { message?: string; code?: number; error_subcode?: number; error_data?: { details?: string } };
}

interface MetaSendResponse extends MetaErrorBody {
  messages?: Array<{ id?: string }>;
}

export function describeMetaError(code: number | undefined, metaMessage: string | undefined): string {
  const friendly = code !== undefined ? FRIENDLY[code] : undefined;
  const base = friendly ?? metaMessage ?? 'Unknown error';
  return `Meta WhatsApp error${code !== undefined ? ` ${code}` : ''}: ${base}`;
}

export interface TemplateMessage {
  to: string;
  templateName: string;
  languageCode: string;
  bodyParams?: string[];
  headerParams?: string[];
  /** Templates with an IMAGE header: a public https link Meta downloads on every send. */
  headerImageUrl?: string;
  /** Authentication templates: the code for the "Copy code" button (Meta requires it in addition to the body variable). */
  otpCode?: string;
  /** Echoed back by Meta on every status webhook (`biz_opaque_callback_data`) — we put the tenant id here so the webhook can stay RLS-scoped. */
  callbackData?: string;
}

/**
 * Meta WhatsApp Cloud API client (plain `fetch`, no SDK): `POST {graph}/{version}/{phoneNumberId}/messages` with a
 * Bearer token. Credentials come ONLY from `resolveWhatsAppConfig()` (super-admin config, env fallback) — nothing is
 * hard-coded, so moving from Meta's sandbox to production is just new credentials.
 *
 * Business-initiated messages MUST be approved templates (`sendTemplate`). `sendText` is free text and only delivers
 * inside the 24-hour customer-service window (the member messaged the business number in the last 24h) — the app never
 * uses it for notifications; it exists for completeness / future replies.
 *
 * Returns `{messageId}` or a definite `{error}`; throws `MetaWhatsAppTransientError` only for retryable failures.
 * Never logs the token, app secret or full phone number.
 */
export class MetaWhatsAppClient {
  constructor(private readonly loadConfig: () => Promise<WhatsAppConfig> = resolveWhatsAppConfig) {}

  async sendTemplate(msg: TemplateMessage, configOverride?: WhatsAppConfig): Promise<WhatsAppSendResult> {
    const components: Array<Record<string, unknown>> = [];
    if (msg.headerImageUrl) components.push({ type: 'header', parameters: [{ type: 'image', image: { link: msg.headerImageUrl } }] });
    else if (msg.headerParams?.length) components.push({ type: 'header', parameters: msg.headerParams.map((text) => ({ type: 'text', text })) });
    if (msg.bodyParams?.length) components.push({ type: 'body', parameters: msg.bodyParams.map((text) => ({ type: 'text', text })) });
    if (msg.otpCode) components.push({ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: msg.otpCode }] });
    const template: Record<string, unknown> = { name: msg.templateName, language: { code: msg.languageCode } };
    if (components.length) template.components = components;
    return this.post(msg.to, { type: 'template', template }, msg.callbackData, configOverride);
  }

  /** Free text — ONLY delivered inside the 24-hour customer-service window. Not used for business-initiated notifications. */
  async sendText(msg: { to: string; body: string; callbackData?: string }, configOverride?: WhatsAppConfig): Promise<WhatsAppSendResult> {
    return this.post(msg.to, { type: 'text', text: { preview_url: false, body: msg.body } }, msg.callbackData, configOverride);
  }

  /**
   * The template as Meta knows it: null = does not exist in that language; 'UNKNOWN' = could not ask (no WhatsApp Business
   * Account ID / token saved, no permission, or Meta unreachable).
   */
  async findTemplate(name: string, languageCode: string, config: WhatsAppConfig): Promise<{ status: string; variableCount: number; imageHeader: boolean } | null | 'UNKNOWN'> {
    if (!config.wabaId || !config.accessToken) return 'UNKNOWN';
    const query = new URLSearchParams({ name, fields: 'name,status,language,components', limit: '100' });
    try {
      const response = await fetch(`${GRAPH_HOST}/${encodeURIComponent(config.graphVersion)}/${encodeURIComponent(config.wabaId)}/message_templates?${query}`, {
        headers: { authorization: `Bearer ${config.accessToken}` },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      const json = (await response.json().catch(() => null)) as { data?: Array<{ name: string; status: string; language: string; components?: Array<{ type: string; format?: string; text?: string }> }> } | null;
      if (!response.ok || !Array.isArray(json?.data)) {
        logger.warn('WhatsApp template lookup refused by Meta', { status: response.status });
        return 'UNKNOWN';
      }
      // Meta's `name` filter also returns names that merely contain it.
      const template = json.data.find((t) => t.name === name && t.language === languageCode);
      if (!template) return null;
      const body = template.components?.find((c) => c.type === 'BODY')?.text ?? '';
      const imageHeader = template.components?.some((c) => c.type === 'HEADER' && c.format === 'IMAGE') ?? false;
      return { status: template.status, variableCount: new Set(body.match(/\{\{\d+\}\}/g) ?? []).size, imageHeader };
    } catch {
      logger.warn('WhatsApp template lookup did not complete');
      return 'UNKNOWN';
    }
  }

  private async post(rawTo: string, payload: Record<string, unknown>, callbackData: string | undefined, configOverride?: WhatsAppConfig): Promise<WhatsAppSendResult> {
    const config = configOverride ?? (await this.loadConfig());
    if (!config.enabled) return { error: WHATSAPP_DISABLED };
    if (!isConfigComplete(config)) return { error: WHATSAPP_NOT_CONFIGURED };
    const to = toWhatsAppNumber(rawTo);
    if (!to) return { error: 'The recipient phone number is not valid.' };

    const body = { messaging_product: 'whatsapp', recipient_type: 'individual', to, ...payload, ...(callbackData ? { biz_opaque_callback_data: callbackData } : {}) };
    const url = `${GRAPH_HOST}/${encodeURIComponent(config.graphVersion)}/${encodeURIComponent(config.phoneNumberId!)}/messages`;

    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { authorization: `Bearer ${config.accessToken}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
      logger.warn('WhatsApp request did not complete', { to: maskPhoneDigits(to), timedOut });
      throw new MetaWhatsAppTransientError(timedOut ? `Meta WhatsApp request timed out after ${REQUEST_TIMEOUT_MS / 1000}s.` : 'Meta WhatsApp request failed (network error).');
    }

    const json = (await response.json().catch(() => null)) as MetaSendResponse | null;
    const messageId = json?.messages?.[0]?.id;
    if (response.ok && messageId) return { messageId };

    const code = json?.error?.code;
    const detail = json?.error?.error_data?.details ?? json?.error?.message;
    const message = describeMetaError(code, detail);
    logger.warn('WhatsApp message rejected by Meta', { to: maskPhoneDigits(to), status: response.status, code });
    if (response.status >= 500 || response.status === 429 || (code !== undefined && RETRYABLE_CODES.has(code))) {
      throw new MetaWhatsAppTransientError(message, code);
    }
    if (response.ok) return { error: 'Meta WhatsApp response did not include a message id.' };
    return { error: message, code };
  }
}

export const metaWhatsAppClient = new MetaWhatsAppClient();
