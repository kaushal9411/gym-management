import { randomBytes } from 'node:crypto';

import type { Prisma } from '@prisma/client';

import { env } from '../../../config/env';
import { encryptSecret } from '../../../core/security/encryption.util';
import { prisma } from '../../../infrastructure/database/prisma';
import { whatsAppLogoUrl } from '../../../infrastructure/whatsapp/logo-header.util';
import { metaWhatsAppClient } from '../../../infrastructure/whatsapp/meta-whatsapp.client';
import { adminAuditLogRepository } from '../../admin-audit/repositories/admin-audit-log.repository';
import { currentPeriodKey } from '../../tenant-notifications/services/channel-gate.service';
import { LOGIN_OTP_WHATSAPP_EVENT, WHATSAPP_EVENTS, WHATSAPP_EVENT_KEYS, type WhatsAppEventDef } from '../constants/whatsapp-events';
import { maskPhoneDigits, readTemplateMappings, type WhatsAppTemplateMapping } from '../utils/whatsapp-template.util';
import type { TestWhatsAppInput, UpdateWhatsAppConfigInput, UpdateWhatsAppTemplatesInput } from '../validators/admin-whatsapp.validators';

import { checkTemplateInMeta } from './meta-template-check.service';
import {
  DEFAULT_GRAPH_API_VERSION,
  invalidateWhatsAppConfigCache,
  isConfigComplete,
  loadWhatsAppConfig,
  resolveWhatsAppConfigFromRow,
  type WhatsAppConfigSource,
} from './whatsapp-config.service';

export interface WhatsAppConfigView {
  provider: 'META_CLOUD_API';
  enabled: boolean;
  /** Switched on + phone number id + access token resolvable (saved here or env). */
  configured: boolean;
  source: WhatsAppConfigSource;
  phoneNumberId: string | null;
  wabaId: string | null;
  graphApiVersion: string;
  defaultGraphApiVersion: string;
  /** True when a saved (not env) value exists for the field — drives the "Saved here / Environment" chips. */
  savedHere: { phoneNumberId: boolean; wabaId: boolean; graphApiVersion: boolean };
  accessTokenSet: boolean;
  accessTokenLast4: string | null;
  accessTokenSource: 'database' | 'environment' | null;
  appSecretSet: boolean;
  appSecretSource: 'database' | 'environment' | null;
  /** Not a credential — the admin pastes it into Meta's webhook settings. Null until generated. */
  verifyToken: string | null;
  webhookUrl: string;
  templateCount: number;
  updatedAt: string | null;
}

export interface WhatsAppTemplatesView {
  templates: WhatsAppTemplateMapping[];
  events: readonly WhatsAppEventDef[];
}

export interface WhatsAppTestResult {
  ok: boolean;
  messageId?: string;
  error?: string;
}

export interface WhatsAppUsageRow {
  tenantId: string;
  tenantName: string;
  /** Accepted by Meta (status SENT — includes messages later delivered / read). */
  sent: number;
  /** Delivered to the handset (delivered or read). */
  delivered: number;
  read: number;
  failed: number;
  /** Never sent: no template mapped, channel off, or quota used up. */
  skipped: number;
  total: number;
}

export interface WhatsAppUsageView {
  month: string;
  rows: WhatsAppUsageRow[];
  totals: Omit<WhatsAppUsageRow, 'tenantId' | 'tenantName'>;
}

export function whatsappWebhookUrl(): string {
  return `${env.publicUrl.replace(/\/+$/, '')}/api/${env.apiVersion}/webhook/whatsapp`;
}

export function generateVerifyToken(): string {
  return `fc_wa_${randomBytes(24).toString('hex')}`;
}

type UsageGroup = { tenantId: string; status: string; providerStatus: string | null; _count: { _all: number } };

/** Pure: grouped delivery-log counts -> per-tenant usage rows (sorted by total desc) + totals. */
export function aggregateWhatsAppUsage(groups: UsageGroup[], names: Map<string, string>): Pick<WhatsAppUsageView, 'rows' | 'totals'> {
  const byTenant = new Map<string, WhatsAppUsageRow>();
  for (const g of groups) {
    let row = byTenant.get(g.tenantId);
    if (!row) {
      row = { tenantId: g.tenantId, tenantName: names.get(g.tenantId) ?? 'Unknown gym', sent: 0, delivered: 0, read: 0, failed: 0, skipped: 0, total: 0 };
      byTenant.set(g.tenantId, row);
    }
    const n = g._count._all;
    row.total += n;
    if (g.status === 'SENT') {
      row.sent += n;
      if (g.providerStatus === 'delivered' || g.providerStatus === 'read') row.delivered += n;
      if (g.providerStatus === 'read') row.read += n;
    } else if (g.status === 'FAILED') {
      row.failed += n;
    } else if (g.status.startsWith('SKIPPED')) {
      row.skipped += n;
    }
  }
  const rows = [...byTenant.values()].sort((a, b) => b.total - a.total || a.tenantName.localeCompare(b.tenantName));
  const totals = rows.reduce(
    (t, r) => ({ sent: t.sent + r.sent, delivered: t.delivered + r.delivered, read: t.read + r.read, failed: t.failed + r.failed, skipped: t.skipped + r.skipped, total: t.total + r.total }),
    { sent: 0, delivered: 0, read: 0, failed: 0, skipped: 0, total: 0 },
  );
  return { rows, totals };
}

/** `''` clears a plain field (null = env/default fallback); `undefined` leaves it untouched. */
function plain(value: string | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  return value === '' ? null : value;
}

/**
 * Super-admin management of the platform's Meta WhatsApp Cloud API account (stored on the `PlatformNotificationCredential`
 * singleton). Secrets (access token, app secret) are AES-256-GCM encrypted, write-only, never returned or audited.
 * Every write invalidates the resolver cache so the next send / webhook uses the new values.
 */
export class AdminWhatsAppService {
  private async findRow() {
    return prisma.platformNotificationCredential.findFirst();
  }

  private async writeRow(existingId: string | undefined, data: Prisma.PlatformNotificationCredentialUncheckedUpdateInput): Promise<string> {
    if (existingId) {
      await prisma.platformNotificationCredential.update({ where: { id: existingId }, data });
      return existingId;
    }
    const created = await prisma.platformNotificationCredential.create({ data: data as Prisma.PlatformNotificationCredentialUncheckedCreateInput, select: { id: true } });
    return created.id;
  }

  async getView(): Promise<WhatsAppConfigView> {
    const row = await this.findRow();
    const config = resolveWhatsAppConfigFromRow(row);
    const tokenFromDb = Boolean(row?.metaWaAccessTokenEncrypted);
    const secretFromDb = Boolean(row?.metaWaAppSecretEncrypted);
    return {
      provider: 'META_CLOUD_API',
      enabled: config.enabled,
      configured: isConfigComplete(config),
      source: config.source,
      phoneNumberId: config.phoneNumberId,
      wabaId: config.wabaId,
      graphApiVersion: config.graphVersion,
      defaultGraphApiVersion: DEFAULT_GRAPH_API_VERSION,
      savedHere: { phoneNumberId: Boolean(row?.metaWaPhoneNumberId), wabaId: Boolean(row?.metaWaWabaId), graphApiVersion: Boolean(row?.metaWaGraphVersion) },
      accessTokenSet: Boolean(config.accessToken),
      accessTokenLast4: config.accessToken ? config.accessToken.slice(-4) : null,
      accessTokenSource: config.accessToken ? (tokenFromDb ? 'database' : 'environment') : null,
      appSecretSet: Boolean(config.appSecret),
      appSecretSource: config.appSecret ? (secretFromDb ? 'database' : 'environment') : null,
      verifyToken: config.verifyToken,
      webhookUrl: whatsappWebhookUrl(),
      templateCount: config.templates.length,
      updatedAt: row?.updatedAt ? row.updatedAt.toISOString() : null,
    };
  }

  async update(input: UpdateWhatsAppConfigInput, adminUserId: string, adminRole: string): Promise<WhatsAppConfigView> {
    const existing = await this.findRow();
    const data: Prisma.PlatformNotificationCredentialUncheckedUpdateInput = {
      metaWaEnabled: input.enabled,
      metaWaPhoneNumberId: plain(input.phoneNumberId),
      metaWaWabaId: plain(input.wabaId),
      metaWaGraphVersion: plain(input.graphApiVersion),
      updatedBy: adminUserId,
    };
    if (input.accessToken) data.metaWaAccessTokenEncrypted = encryptSecret(input.accessToken);
    if (input.appSecret) data.metaWaAppSecretEncrypted = encryptSecret(input.appSecret);
    // The verify token is generated server-side the first time WhatsApp is saved (never chosen by hand).
    if (!existing?.metaWaVerifyToken && !env.metaWhatsApp.verifyToken) data.metaWaVerifyToken = generateVerifyToken();

    const id = await this.writeRow(existing?.id, data);
    invalidateWhatsAppConfigCache();
    await adminAuditLogRepository.record({
      adminUserId,
      actorRole: adminRole,
      action: 'admin.whatsapp_config_updated',
      entityType: 'PlatformNotificationCredential',
      entityId: id,
      // Never the secrets themselves — only which fields changed.
      after: {
        enabled: input.enabled,
        phoneNumberId: input.phoneNumberId,
        wabaId: input.wabaId,
        graphApiVersion: input.graphApiVersion,
        accessTokenReplaced: Boolean(input.accessToken),
        appSecretReplaced: Boolean(input.appSecret),
      },
    });
    return this.getView();
  }

  /** Clears every saved Meta credential (and the verify token); the template mapping is kept. Env fallback applies afterwards. */
  async clear(adminUserId: string, adminRole: string): Promise<WhatsAppConfigView> {
    const existing = await this.findRow();
    if (existing) {
      await prisma.platformNotificationCredential.update({
        where: { id: existing.id },
        data: {
          metaWaEnabled: true,
          metaWaPhoneNumberId: null,
          metaWaWabaId: null,
          metaWaAccessTokenEncrypted: null,
          metaWaAppSecretEncrypted: null,
          metaWaVerifyToken: null,
          metaWaGraphVersion: null,
          updatedBy: adminUserId,
        },
      });
      invalidateWhatsAppConfigCache();
    }
    await adminAuditLogRepository.record({
      adminUserId,
      actorRole: adminRole,
      action: 'admin.whatsapp_config_removed',
      entityType: 'PlatformNotificationCredential',
      entityId: existing?.id ?? 'none',
    });
    return this.getView();
  }

  async regenerateVerifyToken(adminUserId: string, adminRole: string): Promise<WhatsAppConfigView> {
    const existing = await this.findRow();
    const id = await this.writeRow(existing?.id, { metaWaVerifyToken: generateVerifyToken(), updatedBy: adminUserId });
    invalidateWhatsAppConfigCache();
    await adminAuditLogRepository.record({ adminUserId, actorRole: adminRole, action: 'admin.whatsapp_verify_token_regenerated', entityType: 'PlatformNotificationCredential', entityId: id });
    return this.getView();
  }

  async getTemplates(): Promise<WhatsAppTemplatesView> {
    const row = await this.findRow();
    // Mappings of message types that no longer exist are dropped, or saving the list again would be refused.
    const templates = readTemplateMappings(row?.metaWaTemplates).filter((t) => WHATSAPP_EVENT_KEYS.includes(t.eventKey));
    return { templates, events: WHATSAPP_EVENTS };
  }

  async updateTemplates(input: UpdateWhatsAppTemplatesInput, adminUserId: string, adminRole: string): Promise<WhatsAppTemplatesView> {
    const existing = await this.findRow();
    const before = readTemplateMappings(existing?.metaWaTemplates);
    const wanted: WhatsAppTemplateMapping[] = input.templates.map((t) => ({
      eventKey: t.eventKey,
      templateName: t.templateName,
      languageCode: t.languageCode,
      bodyParams: t.bodyParams,
      headerParams: t.headerParams ?? [],
      ...(t.logoHeader ? { logoHeader: true } : {}),
      ...(t.bodyText ? { bodyText: t.bodyText } : {}),
    }));
    const templates = await this.matchHeadersWithMeta(wanted, before);
    const id = await this.writeRow(existing?.id, { metaWaTemplates: templates as unknown as Prisma.InputJsonValue, updatedBy: adminUserId });
    invalidateWhatsAppConfigCache();
    await adminAuditLogRepository.record({
      adminUserId,
      actorRole: adminRole,
      action: 'admin.whatsapp_templates_updated',
      entityType: 'PlatformNotificationCredential',
      entityId: id,
      before: { templates: before },
      after: { templates },
    });
    return this.getTemplates();
  }

  /**
   * New / changed rows are checked with Meta (`checkTemplateInMeta`), and Meta's answer about the image header wins over the
   * checkbox: a logo sent to a template without one, or the reverse, makes Meta refuse every message.
   */
  private async matchHeadersWithMeta(wanted: WhatsAppTemplateMapping[], before: WhatsAppTemplateMapping[]): Promise<WhatsAppTemplateMapping[]> {
    const same = (a: WhatsAppTemplateMapping, b: WhatsAppTemplateMapping) => a.eventKey === b.eventKey && a.templateName === b.templateName && a.languageCode === b.languageCode && a.bodyParams.join() === b.bodyParams.join() && Boolean(a.logoHeader) === Boolean(b.logoHeader);
    return Promise.all(
      wanted.map(async (t) => {
        if (t.eventKey === LOGIN_OTP_WHATSAPP_EVENT || before.some((b) => same(t, b))) return t;
        const found = await checkTemplateInMeta(t, t.bodyParams.length);
        if (!found) return t;
        const { logoHeader: _checkbox, ...rest } = t;
        return found.imageHeader ? { ...rest, headerParams: [], logoHeader: true } : rest;
      }),
    );
  }

  /** Sends one template message with the CURRENT saved/env credentials (uncached). Never throws for a Meta problem. */
  async sendTest(input: TestWhatsAppInput, adminUserId: string, adminRole: string): Promise<WhatsAppTestResult> {
    const config = await loadWhatsAppConfig();
    let result: WhatsAppTestResult;
    if (!config.enabled) {
      result = { ok: false, error: 'WhatsApp sending is switched off. Turn it on and save first.' };
    } else if (!isConfigComplete(config)) {
      result = { ok: false, error: 'WhatsApp is not configured: enter the Phone number ID and Access token (from Meta > WhatsApp > API Setup) and save first.' };
    } else {
      try {
        const found = await metaWhatsAppClient.findTemplate(input.templateName, input.languageCode, config);
        const needsImage = found && found !== 'UNKNOWN' ? found.imageHeader : config.templates.some((t) => t.logoHeader && t.templateName === input.templateName);
        const sent = await metaWhatsAppClient.sendTemplate(
          { to: input.to, templateName: input.templateName, languageCode: input.languageCode, bodyParams: input.bodyParams, ...(needsImage ? { headerImageUrl: whatsAppLogoUrl(null) } : {}) },
          config,
        );
        result = 'messageId' in sent ? { ok: true, messageId: sent.messageId } : { ok: false, error: sent.error };
      } catch (error) {
        result = { ok: false, error: error instanceof Error ? error.message : 'WhatsApp test failed.' };
      }
    }
    await adminAuditLogRepository.record({
      adminUserId,
      actorRole: adminRole,
      action: 'admin.whatsapp_test_sent',
      entityType: 'PlatformNotificationCredential',
      entityId: 'whatsapp',
      after: { to: maskPhoneDigits(input.to), templateName: input.templateName, languageCode: input.languageCode, ok: result.ok },
    });
    return result;
  }

  /**
   * WhatsApp message counts per gym for one UTC calendar month (same period definition as the channel quota). Billing is
   * not decided yet — this only COUNTS. Cross-tenant by design: raw `prisma` (admin plane reads across every tenant —
   * same dev-superuser-bypasses-RLS caveat as `tenant-list.repository.ts`).
   */
  async usage(month?: string): Promise<WhatsAppUsageView> {
    const period = month ?? currentPeriodKey();
    const [y, m] = period.split('-').map(Number) as [number, number];
    const from = new Date(Date.UTC(y, m - 1, 1));
    const to = new Date(Date.UTC(y, m, 1));
    const groups = await prisma.notificationDeliveryLog.groupBy({
      by: ['tenantId', 'status', 'providerStatus'],
      where: { channel: 'WHATSAPP', createdAt: { gte: from, lt: to } },
      _count: { _all: true },
    });
    const ids = [...new Set(groups.map((g) => g.tenantId))];
    const tenants = ids.length ? await prisma.tenant.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
    const { rows, totals } = aggregateWhatsAppUsage(groups as UsageGroup[], new Map(tenants.map((t) => [t.id, t.name])));
    return { month: period, rows, totals };
  }
}

export const adminWhatsAppService = new AdminWhatsAppService();
