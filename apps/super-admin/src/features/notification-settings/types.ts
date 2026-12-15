export interface PlatformNotificationCredentials {
  smtpHost: string | null;
  smtpPort: number | null;
  smtpUser: string | null;
  hasSmtpPassword: boolean;
  smtpPasswordMasked: string | null;
  smtpFromName: string | null;
  smtpFromAddress: string | null;
  kaleyraSid: string | null;
  hasKaleyraApiKey: boolean;
  kaleyraApiKeyMasked: string | null;
  kaleyraApiDomain: string | null;
  kaleyraSmsSenderId: string | null;
  kaleyraConfigured: boolean;
}

export interface UpdatePlatformNotificationCredentialsInput {
  smtpHost?: string;
  smtpPort?: number;
  smtpUser?: string;
  smtpPassword?: string;
  smtpFromName?: string;
  smtpFromAddress?: string;
  kaleyraSid?: string;
  kaleyraApiKey?: string;
  kaleyraApiDomain?: string;
  kaleyraSmsSenderId?: string;
}

// ── WhatsApp (Meta WhatsApp Cloud API) — `/admin/notification-settings/whatsapp*` ──

export type WhatsAppConfigSource = 'database' | 'environment' | 'mixed' | 'none';

export interface WhatsAppConfig {
  provider: 'META_CLOUD_API';
  enabled: boolean;
  configured: boolean;
  source: WhatsAppConfigSource;
  phoneNumberId: string | null;
  wabaId: string | null;
  graphApiVersion: string;
  defaultGraphApiVersion: string;
  savedHere: { phoneNumberId: boolean; wabaId: boolean; graphApiVersion: boolean };
  accessTokenSet: boolean;
  accessTokenLast4: string | null;
  accessTokenSource: 'database' | 'environment' | null;
  appSecretSet: boolean;
  appSecretSource: 'database' | 'environment' | null;
  verifyToken: string | null;
  webhookUrl: string;
  templateCount: number;
  updatedAt: string | null;
}

export interface SaveWhatsAppConfigInput {
  enabled?: boolean;
  phoneNumberId?: string;
  wabaId?: string;
  graphApiVersion?: string;
  accessToken?: string;
  appSecret?: string;
}

export interface TestWhatsAppInput {
  to: string;
  templateName?: string;
  languageCode?: string;
}

export interface TestWhatsAppResult {
  ok: boolean;
  messageId?: string;
  error?: string;
}

export interface WhatsAppTemplateMapping {
  eventKey: string;
  templateName: string;
  languageCode: string;
  bodyParams: string[];
  headerParams: string[];
}

export interface WhatsAppEventDef {
  key: string;
  label: string;
  group: 'event' | 'automation' | 'campaign';
  variables: string[];
}

export interface WhatsAppTemplates {
  templates: WhatsAppTemplateMapping[];
  events: WhatsAppEventDef[];
}

export interface WhatsAppUsageRow {
  tenantId: string;
  tenantName: string;
  sent: number;
  delivered: number;
  read: number;
  failed: number;
  skipped: number;
  total: number;
}

export interface WhatsAppUsage {
  month: string;
  rows: WhatsAppUsageRow[];
  totals: Omit<WhatsAppUsageRow, 'tenantId' | 'tenantName'>;
}
