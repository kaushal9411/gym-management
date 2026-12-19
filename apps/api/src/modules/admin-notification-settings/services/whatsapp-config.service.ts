import { env } from '../../../config/env';
import { logger } from '../../../core/logging/logger';
import { decryptSecret } from '../../../core/security/encryption.util';
import { prisma } from '../../../infrastructure/database/prisma';
import { getTenantScopedClient } from '../../../infrastructure/database/tenant-scoped-client';
import { readTemplateMappings, templateTextParams, type WhatsAppTemplateMapping } from '../utils/whatsapp-template.util';

/** Used when neither the saved row nor `META_WA_GRAPH_VERSION` names one. Configurable — never hard-coded at call sites. */
export const DEFAULT_GRAPH_API_VERSION = 'v25.0';

export type WhatsAppConfigSource = 'database' | 'environment' | 'mixed' | 'none';

export interface WhatsAppConfig {
  /** False only when the super admin switched WhatsApp off on the saved row. */
  enabled: boolean;
  phoneNumberId: string | null;
  wabaId: string | null;
  accessToken: string | null;
  appSecret: string | null;
  verifyToken: string | null;
  graphVersion: string;
  templates: WhatsAppTemplateMapping[];
  /** Where the send credentials (phone number id + token) came from. */
  source: WhatsAppConfigSource;
}

/** The slice of `PlatformNotificationCredential` this resolver reads. */
export interface WhatsAppCredentialRow {
  metaWaEnabled: boolean;
  metaWaPhoneNumberId: string | null;
  metaWaWabaId: string | null;
  metaWaAccessTokenEncrypted: string | null;
  metaWaAppSecretEncrypted: string | null;
  metaWaVerifyToken: string | null;
  metaWaGraphVersion: string | null;
  metaWaTemplates: unknown;
}

const CACHE_TTL_MS = 30_000;
let cached: { value: WhatsAppConfig; expiresAt: number } | null = null;

function safeDecrypt(value: string | null, label: string): string | null {
  if (!value) return null;
  try {
    return decryptSecret(value);
  } catch {
    // e.g. ENCRYPTION_KEY rotated — treat as missing (env fallback applies) rather than failing every send.
    logger.warn(`Stored WhatsApp ${label} could not be decrypted; falling back to environment configuration.`);
    return null;
  }
}

/**
 * Pure: the effective Meta WhatsApp config. Field by field, the super admin's saved value wins and `env.metaWhatsApp.*`
 * is the bootstrap fallback (same precedence the rest of `PlatformNotificationCredential` uses for SMTP / Kaleyra SMS).
 */
export function resolveWhatsAppConfigFromRow(row: WhatsAppCredentialRow | null): WhatsAppConfig {
  const e = env.metaWhatsApp;
  const dbPhone = row?.metaWaPhoneNumberId ?? null;
  const dbToken = safeDecrypt(row?.metaWaAccessTokenEncrypted ?? null, 'access token');
  const phoneNumberId = dbPhone ?? e.phoneNumberId ?? null;
  const accessToken = dbToken ?? e.accessToken ?? null;
  const fromDb = Boolean(dbPhone) || Boolean(dbToken);
  const fromEnv = (!dbPhone && Boolean(e.phoneNumberId)) || (!dbToken && Boolean(e.accessToken));
  const source: WhatsAppConfigSource = !phoneNumberId && !accessToken ? 'none' : fromDb && fromEnv ? 'mixed' : fromDb ? 'database' : 'environment';
  return {
    enabled: row ? row.metaWaEnabled : true,
    phoneNumberId,
    wabaId: row?.metaWaWabaId ?? e.wabaId ?? null,
    accessToken,
    appSecret: safeDecrypt(row?.metaWaAppSecretEncrypted ?? null, 'app secret') ?? e.appSecret ?? null,
    verifyToken: row?.metaWaVerifyToken ?? e.verifyToken ?? null,
    graphVersion: row?.metaWaGraphVersion ?? e.graphVersion ?? DEFAULT_GRAPH_API_VERSION,
    templates: readTemplateMappings(row?.metaWaTemplates),
    source,
  };
}

/** Uncached — the admin endpoints use this so the settings page is always truthful. */
export async function loadWhatsAppConfig(): Promise<WhatsAppConfig> {
  const row = await prisma.platformNotificationCredential.findFirst();
  return resolveWhatsAppConfigFromRow(row);
}

/** The single source of truth for every WhatsApp send / webhook check. Cached ~30s; every admin save calls `invalidateWhatsAppConfigCache()`. */
export async function resolveWhatsAppConfig(): Promise<WhatsAppConfig> {
  const now = Date.now();
  if (cached && cached.expiresAt > now) return cached.value;
  const value = await loadWhatsAppConfig();
  cached = { value, expiresAt: now + CACHE_TTL_MS };
  return value;
}

export function invalidateWhatsAppConfigCache(): void {
  cached = null;
}

/** Can a WhatsApp message actually be sent right now (switched on + phone number id + access token)? */
export function isConfigComplete(config: WhatsAppConfig): boolean {
  return config.enabled && Boolean(config.phoneNumberId && config.accessToken);
}

export async function isWhatsAppConfigured(): Promise<boolean> {
  return isConfigComplete(await resolveWhatsAppConfig());
}

/**
 * The template to send for one gym + event: the gym's own approved wording, else the platform default, else null
 * (=> the WhatsApp copy is skipped, never sent as free text). A request still waiting for approval changes nothing.
 */
export async function findWhatsAppTemplate(tenantId: string, eventKey: string): Promise<WhatsAppTemplateMapping | null> {
  const own = await getTenantScopedClient(tenantId).tenantWhatsAppTemplate.findFirst({ where: { tenantId, eventKey, status: 'APPROVED' } });
  if (own?.templateName && own.languageCode) {
    return { eventKey, templateName: own.templateName, languageCode: own.languageCode, bodyParams: templateTextParams(own.bodyText), headerParams: [], logoHeader: own.logoHeader, bodyText: own.bodyText };
  }
  const config = await resolveWhatsAppConfig();
  return config.templates.find((t) => t.eventKey === eventKey) ?? null;
}
