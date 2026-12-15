import { logger } from '../../core/logging/logger';
import { platformNotificationCredentialService } from '../../modules/admin-notification-settings/services/platform-notification-credential.service';

export interface MessageSendResult {
  messageId: string;
}

/** A failure that is deliberately never thrown (unconfigured platform, or configured without an SMS sender id) — distinct from a genuine Kaleyra API error, which IS still thrown/rethrown past this client. */
export interface MessageSendSkipped {
  error: string;
}

interface KaleyraSmsResponse {
  sms?: Array<{ message_id?: string }>;
}

/**
 * Thin Kaleyra Messages API wrapper — SMS ONLY (WhatsApp moved to Meta's WhatsApp Cloud API,
 * `infrastructure/whatsapp/meta-whatsapp.client.ts`). Plain REST, no SDK: `POST /v1/{sid}/sms/json`.
 * Credentials are resolved fresh on every send via `PlatformNotificationCredentialService` (DB row,
 * falling back to `.env`) — never cached, so an admin's credential update takes effect on the very
 * next send. The NOT CONFIGURED case returns `{error}` (never thrown); a genuine Kaleyra API error IS
 * rethrown so `sms.worker.ts` can retry and then write a FAILED delivery-log row.
 */
class KaleyraClient {
  async sendSms(params: { to: string; body: string }): Promise<MessageSendResult | MessageSendSkipped> {
    const config = await platformNotificationCredentialService.resolveMessagingConfig().catch(() => null);
    if (!config) {
      const error = 'Kaleyra is not configured.';
      logger.warn(`SMS not sent — ${error}`, { to: params.to });
      return { error };
    }
    if (!config.smsSenderId) {
      const error = 'No Kaleyra SMS sender id is configured.';
      logger.warn(`SMS not sent — ${error}`, { to: params.to });
      return { error };
    }

    const response = await fetch(`https://${config.apiDomain}/v1/${config.sid}/sms/json`, {
      method: 'POST',
      headers: { 'api-key': config.apiKey, 'content-type': 'application/json' },
      body: JSON.stringify({ sms: [{ to: toDigits(params.to), from: config.smsSenderId, body: params.body }] }),
    });
    if (!response.ok) throw new Error(`Kaleyra SMS request failed: ${response.status} ${await response.text()}`);
    const body = (await response.json()) as KaleyraSmsResponse;
    const messageId = body.sms?.[0]?.message_id;
    if (!messageId) throw new Error('Kaleyra SMS response did not include a message_id.');
    return { messageId };
  }
}

/** Kaleyra's SMS `to` field is numeric (no `+`) — strips everything but digits, from the shared `+91...` E.164 form the rest of the app uses. */
function toDigits(phone: string): string {
  return phone.replace(/\D/g, '');
}

export const kaleyraClient = new KaleyraClient();
