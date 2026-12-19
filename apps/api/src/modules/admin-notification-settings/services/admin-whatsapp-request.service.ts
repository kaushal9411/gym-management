import type { TenantWhatsAppTemplate } from '@prisma/client';

import { AppError, NotFoundError } from '../../../core/errors/app-error';
import { ErrorCode } from '../../../core/errors/error-codes';
import { logger } from '../../../core/logging/logger';
import { prisma } from '../../../infrastructure/database/prisma';
import { adminAuditLogRepository } from '../../admin-audit/repositories/admin-audit-log.repository';
import { tenantNotificationService } from '../../tenant-notifications/services/tenant-notification.service';
import { whatsappEventDef, type WhatsAppCategory } from '../constants/whatsapp-events';
import { templateTextParams, toMetaBody } from '../utils/whatsapp-template.util';

import { checkTemplateInMeta } from './meta-template-check.service';
import { loadWhatsAppConfig } from './whatsapp-config.service';

export type WhatsAppRequestFilter = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface WhatsAppRequestView {
  id: string;
  tenantId: string;
  tenantName: string;
  tenantSlug: string;
  eventKey: string;
  eventLabel: string;
  category: WhatsAppCategory;
  status: TenantWhatsAppTemplate['status'];
  bodyText: string;
  /** `{{1}}` form, ready to paste into Meta's template editor. */
  metaBody: string;
  params: Array<{ index: number; name: string; sample: string }>;
  suggestedTemplateName: string;
  /** What the gym's members get today (its own approved text, else the platform default). */
  currentText: string | null;
  templateName: string | null;
  languageCode: string | null;
  reviewNote: string | null;
  submittedByName: string | null;
  submittedAt: string;
  reviewedAt: string | null;
}

type RequestRow = TenantWhatsAppTemplate & { tenant: { name: string; slug: string } };
const WITH_TENANT = { tenant: { select: { name: true, slug: true } } } as const;
const MAX_LISTED = 200;

/** Meta names allow only lowercase letters, digits and `_`; the gym's slug and the request id keep two gyms / two attempts apart. */
export function suggestTemplateName(base: string, slug: string, requestId: string): string {
  return `${base}_${slug.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${requestId.slice(0, 4)}`;
}

/**
 * Super-admin review of gyms' own WhatsApp wording. The admin creates the text as a template in Meta, waits for Meta to
 * approve it, then approves it here — only from that moment does that one gym send it. Cross-tenant by design (raw
 * `prisma`, like the usage report).
 */
export class AdminWhatsAppRequestService {
  async list(status: WhatsAppRequestFilter): Promise<{ pendingCount: number; items: WhatsAppRequestView[] }> {
    const [pendingCount, rows] = await Promise.all([
      prisma.tenantWhatsAppTemplate.count({ where: { status: 'PENDING' } }),
      prisma.tenantWhatsAppTemplate.findMany({ where: { status }, include: WITH_TENANT, orderBy: { createdAt: status === 'PENDING' ? 'asc' : 'desc' }, take: MAX_LISTED }),
    ]);
    return { pendingCount, items: await this.toViews(rows) };
  }

  async approve(id: string, input: { templateName: string; languageCode: string }, adminUserId: string, adminRole: string): Promise<{ view: WhatsAppRequestView; checkedWithMeta: boolean }> {
    const row = await this.mustFind(id, 'PENDING');
    const inMeta = await checkTemplateInMeta(input, templateTextParams(row.bodyText).length);
    const checkedWithMeta = inMeta !== null;
    // Sending a logo to a template without an image header (or the reverse) makes Meta refuse every message, so what Meta says wins.
    const logoHeader = inMeta?.imageHeader ?? true;
    await prisma.$transaction(async (tx) => {
      await tx.tenantWhatsAppTemplate.updateMany({ where: { tenantId: row.tenantId, eventKey: row.eventKey, status: 'APPROVED' }, data: { status: 'REPLACED' } });
      // Re-checks PENDING: the gym may have withdrawn or rewritten it while the admin was reading.
      const { count } = await tx.tenantWhatsAppTemplate.updateMany({
        where: { id, status: 'PENDING' },
        data: { status: 'APPROVED', templateName: input.templateName, languageCode: input.languageCode, logoHeader, reviewNote: null, reviewedBy: adminUserId, reviewedAt: new Date() },
      });
      if (!count) throw this.alreadyHandled();
    });
    await this.finish(row, 'admin.whatsapp_request_approved', { ...input, logoHeader, checkedWithMeta }, adminUserId, adminRole, 'WhatsApp message approved', `Your new "${this.label(row)}" WhatsApp message is approved and is used from now on.`);
    return { view: await this.view(id), checkedWithMeta };
  }

  async reject(id: string, reason: string, adminUserId: string, adminRole: string): Promise<WhatsAppRequestView> {
    const row = await this.mustFind(id, 'PENDING');
    const { count } = await prisma.tenantWhatsAppTemplate.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'REJECTED', reviewNote: reason, reviewedBy: adminUserId, reviewedAt: new Date() } });
    if (!count) throw this.alreadyHandled();
    await this.finish(row, 'admin.whatsapp_request_rejected', { reason }, adminUserId, adminRole, 'WhatsApp message not approved', `Your "${this.label(row)}" WhatsApp message was not approved: ${reason} Your members keep getting the current message.`);
    return this.view(id);
  }

  /** Takes an approved template out of use (e.g. Meta paused it); the gym sends the platform default again. */
  async revoke(id: string, adminUserId: string, adminRole: string): Promise<WhatsAppRequestView> {
    const row = await this.mustFind(id, 'APPROVED');
    const { count } = await prisma.tenantWhatsAppTemplate.updateMany({ where: { id, status: 'APPROVED' }, data: { status: 'REPLACED' } });
    if (!count) throw this.alreadyHandled();
    await this.finish(row, 'admin.whatsapp_request_revoked', {}, adminUserId, adminRole, 'WhatsApp message changed', `Your own "${this.label(row)}" WhatsApp message is no longer used. Your members get the default message again.`);
    return this.view(id);
  }

  private async finish(row: RequestRow, action: string, after: Record<string, unknown>, adminUserId: string, adminRole: string, title: string, body: string): Promise<void> {
    await adminAuditLogRepository.record({ adminUserId, actorRole: adminRole, action, entityType: 'TenantWhatsAppTemplate', entityId: row.id, after: { tenantId: row.tenantId, eventKey: row.eventKey, ...after } });
    // The decision is already saved; a failed notice must not turn it into an error for the admin.
    await tenantNotificationService
      .notifyTenant(row.tenantId, 'SYSTEM', title, body)
      .catch((error: unknown) => logger.warn('WhatsApp review notice failed', { tenantId: row.tenantId, error: error instanceof Error ? error.message : String(error) }));
  }

  private label(row: RequestRow): string {
    return (whatsappEventDef(row.eventKey)?.label ?? row.eventKey).replace(/^Automation: /, '');
  }

  private alreadyHandled(): AppError {
    return new AppError(ErrorCode.CONFLICT, 'This request was changed or already handled. Refresh the list.', 409);
  }

  private async mustFind(id: string, status: TenantWhatsAppTemplate['status']): Promise<RequestRow> {
    const row = await prisma.tenantWhatsAppTemplate.findUnique({ where: { id }, include: WITH_TENANT });
    if (!row) throw new NotFoundError('Request not found.');
    if (row.status !== status) throw this.alreadyHandled();
    return row;
  }

  private async view(id: string): Promise<WhatsAppRequestView> {
    const row = await prisma.tenantWhatsAppTemplate.findUniqueOrThrow({ where: { id }, include: WITH_TENANT });
    return (await this.toViews([row]))[0]!;
  }

  private async toViews(rows: RequestRow[]): Promise<WhatsAppRequestView[]> {
    const userIds = [...new Set(rows.map((r) => r.submittedBy).filter((x): x is string => Boolean(x)))];
    const [users, live, config] = await Promise.all([
      prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }),
      prisma.tenantWhatsAppTemplate.findMany({ where: { status: 'APPROVED', tenantId: { in: [...new Set(rows.map((r) => r.tenantId))] } }, select: { tenantId: true, eventKey: true, bodyText: true } }),
      loadWhatsAppConfig(),
    ]);
    const names = new Map(users.map((u) => [u.id, u.name]));
    return rows.map((r) => {
      const def = whatsappEventDef(r.eventKey);
      return {
        id: r.id,
        tenantId: r.tenantId,
        tenantName: r.tenant.name,
        tenantSlug: r.tenant.slug,
        eventKey: r.eventKey,
        eventLabel: this.label(r),
        category: def?.category ?? 'UTILITY',
        status: r.status,
        bodyText: r.bodyText,
        metaBody: toMetaBody(r.bodyText),
        params: templateTextParams(r.bodyText).map((name, i) => ({ index: i + 1, name, sample: def?.samples[name] ?? 'Sample' })),
        suggestedTemplateName: suggestTemplateName(def?.suggestedName ?? 'message', r.tenant.slug, r.id),
        currentText: live.find((l) => l.tenantId === r.tenantId && l.eventKey === r.eventKey)?.bodyText ?? config.templates.find((t) => t.eventKey === r.eventKey)?.bodyText ?? null,
        templateName: r.templateName,
        languageCode: r.languageCode,
        reviewNote: r.reviewNote,
        submittedByName: r.submittedBy ? (names.get(r.submittedBy) ?? null) : null,
        submittedAt: r.createdAt.toISOString(),
        reviewedAt: r.reviewedAt?.toISOString() ?? null,
      };
    });
  }
}

export const adminWhatsAppRequestService = new AdminWhatsAppRequestService();
