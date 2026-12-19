import type { EmailTemplate } from '@prisma/client';

import { NotFoundError, ValidationError } from '../../../core/errors/app-error';
import { prisma } from '../../../infrastructure/database/prisma';
import { adminAuditLogRepository } from '../../admin-audit/repositories/admin-audit-log.repository';
import { findPlaceholderIssues } from '../../communications/utils/placeholder.util';
import { DEFAULT_TEMPLATES, PLATFORM_ONLY_EMAILS } from '../../tenant-notifications/constants/default-templates';

export interface AdminEmailTemplateView {
  key: string;
  label: string;
  description: string;
  /** False for security emails, which only the super admin can reword. */
  gymEditable: boolean;
  variables: string[];
  /** The text gyms without their own version send right now. */
  subject: string;
  body: string;
  defaultSubject: string;
  defaultBody: string;
  isCustom: boolean;
  gymsCustomized: number;
  updatedAt: string | null;
}

type Def = Pick<AdminEmailTemplateView, 'key' | 'label' | 'description' | 'gymEditable' | 'variables' | 'defaultSubject' | 'defaultBody'>;

const DEFS: readonly Def[] = [
  ...Object.values(DEFAULT_TEMPLATES).map((t) => ({ key: t.type as string, label: t.label, description: t.description, gymEditable: true, variables: t.variables, defaultSubject: t.titleTemplate, defaultBody: t.bodyTemplate })),
  ...Object.entries(PLATFORM_ONLY_EMAILS).map(([key, t]) => ({ key, label: t.label, description: t.description, gymEditable: false, variables: [...t.variables], defaultSubject: t.titleTemplate, defaultBody: t.bodyTemplate })),
];

/** The super admin's default email / app-message texts. A gym without its own text uses these from the next message on. */
export class AdminEmailTemplateService {
  async list(): Promise<{ templates: AdminEmailTemplateView[] }> {
    const [rows, gyms] = await Promise.all([
      prisma.emailTemplate.findMany(),
      prisma.notificationTemplate.groupBy({ by: ['type'], where: { titleTemplate: { not: null } }, _count: { _all: true } }),
    ]);
    return { templates: DEFS.map((def) => this.toView(def, rows.find((r) => r.key === def.key), gyms.find((g) => g.type === def.key)?._count._all ?? 0)) };
  }

  async save(key: string, input: { subject: string; body: string }, adminUserId: string, adminRole: string): Promise<AdminEmailTemplateView> {
    const def = this.def(key);
    const fields = [
      ...findPlaceholderIssues(input.subject, def.variables).map((message) => ({ field: 'subject', message })),
      ...findPlaceholderIssues(input.body, def.variables).map((message) => ({ field: 'body', message })),
    ];
    if (fields.length) throw new ValidationError(fields[0]!.message, { fields });
    const before = await prisma.emailTemplate.findUnique({ where: { key } });
    const data = { subject: input.subject, body: input.body, variables: def.variables, isActive: true };
    await prisma.emailTemplate.upsert({ where: { key }, create: { key, ...data }, update: data });
    await adminAuditLogRepository.record({
      adminUserId,
      actorRole: adminRole,
      action: 'admin.email_template_updated',
      entityType: 'EmailTemplate',
      entityId: key,
      before: before ? { subject: before.subject, body: before.body } : undefined,
      after: { ...input },
    });
    return this.one(key);
  }

  /** Removes the platform text; the built-in one applies again. Gyms' own texts are untouched. */
  async remove(key: string, adminUserId: string, adminRole: string): Promise<AdminEmailTemplateView> {
    this.def(key);
    const { count } = await prisma.emailTemplate.deleteMany({ where: { key } });
    if (count) await adminAuditLogRepository.record({ adminUserId, actorRole: adminRole, action: 'admin.email_template_deleted', entityType: 'EmailTemplate', entityId: key });
    return this.one(key);
  }

  private def(key: string): Def {
    const def = DEFS.find((d) => d.key === key);
    if (!def) throw new NotFoundError('This message type does not exist.');
    return def;
  }

  private async one(key: string): Promise<AdminEmailTemplateView> {
    return (await this.list()).templates.find((t) => t.key === key)!;
  }

  private toView(def: Def, row: EmailTemplate | undefined, gymsCustomized: number): AdminEmailTemplateView {
    const own = row?.isActive ? row : undefined;
    return { ...def, subject: own?.subject ?? def.defaultSubject, body: own?.body ?? def.defaultBody, isCustom: Boolean(own), gymsCustomized, updatedAt: own?.updatedAt.toISOString() ?? null };
  }
}

export const adminEmailTemplateService = new AdminEmailTemplateService();
