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
  /** The template has an image header in Meta; every gym's own logo is sent in it. */
  logoHeader?: boolean;
  /** Wording with `{{name}}` placeholders, shown to gyms. Missing on older mappings and on LOGIN_OTP. */
  bodyText?: string | null;
}

export type WhatsAppTemplateCategory = 'UTILITY' | 'MARKETING' | 'AUTHENTICATION';

export interface WhatsAppEventDef {
  key: string;
  label: string;
  group: 'event' | 'automation' | 'campaign';
  variables: string[];
  suggestedName: string;
  /** '' for LOGIN_OTP: Meta fixes that wording. */
  suggestedText: string;
  category: WhatsAppTemplateCategory;
  samples: Record<string, string>;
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

export type WhatsAppRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED' | 'REPLACED';
export type WhatsAppRequestFilter = Extract<WhatsAppRequestStatus, 'PENDING' | 'APPROVED' | 'REJECTED'>;

export interface WhatsAppTemplateParam {
  index: number;
  name: string;
  sample: string;
}

/** A gym's own wording for one WhatsApp message, waiting for (or after) the super admin's decision. */
export interface WhatsAppTemplateRequest {
  id: string;
  tenantId: string;
  tenantName: string;
  tenantSlug: string;
  eventKey: string;
  eventLabel: string;
  category: WhatsAppTemplateCategory;
  status: WhatsAppRequestStatus;
  bodyText: string;
  /** `{{1}} {{2}}` form to paste in Meta. */
  metaBody: string;
  params: WhatsAppTemplateParam[];
  suggestedTemplateName: string;
  /** What the gym sends today; null = nothing. */
  currentText: string | null;
  templateName: string | null;
  languageCode: string | null;
  reviewNote: string | null;
  submittedByName: string | null;
  submittedAt: string;
  reviewedAt: string | null;
}

export interface WhatsAppTemplateRequests {
  pendingCount: number;
  items: WhatsAppTemplateRequest[];
}

// ── Default email templates — `/admin/notification-settings/email-templates` ──

export interface EmailTemplate {
  key: string;
  label: string;
  description: string;
  /** false = gyms cannot change this one. */
  gymEditable: boolean;
  variables: string[];
  /** Effective now. */
  subject: string;
  body: string;
  /** Built-in text that applies again after a reset. */
  defaultSubject: string;
  defaultBody: string;
  isCustom: boolean;
  gymsCustomized: number;
  updatedAt: string | null;
}
