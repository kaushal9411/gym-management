import type { NotificationTemplateType, TenantNotificationChannel } from '@prisma/client';

import { ValidationError } from '../../../core/errors/app-error';
import { prisma } from '../../../infrastructure/database/prisma';
import { getTenantScopedClient } from '../../../infrastructure/database/tenant-scoped-client';
import type { EmailCopy } from '../../../infrastructure/mail/templates/base-layout';
import { AuditLogRepository } from '../../authentication/repositories/audit-log.repository';
import type { IamActor } from '../../authentication/utils/actor.util';
import { findPlaceholderIssues, singleLine } from '../../communications/utils/placeholder.util';
import { DEFAULT_TEMPLATES, renderTemplate, type DefaultTemplate, type PlatformOnlyEmailKey } from '../constants/default-templates';
import { NotificationTemplateRepository } from '../repositories/notification-template.repository';

/** Whose words are sent: the gym's own, the super admin's default, or the text shipped with the app. */
export type TemplateTextSource = 'GYM' | 'PLATFORM' | 'BUILT_IN';

export interface EffectiveTemplateDto {
  type: NotificationTemplateType;
  label: string;
  description: string;
  channels: TenantNotificationChannel[];
  titleTemplate: string;
  bodyTemplate: string;
  isActive: boolean;
  /** The gym changed anything (text, channels or on/off). */
  isCustomized: boolean;
  textSource: TemplateTextSource;
  /** What applies if the gym resets. */
  defaultTitle: string;
  defaultBody: string;
  variables: string[];
  alwaysOn: boolean;
}

interface Override {
  channels: TenantNotificationChannel[];
  titleTemplate: string | null;
  bodyTemplate: string | null;
  isActive: boolean;
}

interface PlatformText {
  subject: string;
  body: string;
}

/** Gyms that customised a text before `{{gymName}}` existed used `{{tenantName}}`; both render, only one is offered. */
const modern = (text: string): string => text.replaceAll('{{tenantName}}', '{{gymName}}');

export function toEffective(def: DefaultTemplate, override: Override | null, platform: PlatformText | null): EffectiveTemplateDto {
  const defaultTitle = platform?.subject ?? def.titleTemplate;
  const defaultBody = platform?.body ?? def.bodyTemplate;
  const own = override !== null && override.titleTemplate !== null && override.bodyTemplate !== null;
  const alwaysOn = def.alwaysOn ?? false;
  return {
    type: def.type,
    label: def.label,
    description: def.description,
    channels: alwaysOn ? def.channels : (override?.channels ?? def.channels),
    titleTemplate: own ? modern(override.titleTemplate!) : defaultTitle,
    bodyTemplate: own ? modern(override.bodyTemplate!) : defaultBody,
    isActive: alwaysOn ? true : (override?.isActive ?? true),
    isCustomized: override !== null,
    textSource: own ? 'GYM' : platform ? 'PLATFORM' : 'BUILT_IN',
    defaultTitle,
    defaultBody,
    variables: def.variables,
    alwaysOn,
  };
}

const platformText = (row: { subject: string; body: string; isActive: boolean } | null | undefined): PlatformText | null => (row?.isActive ? row : null);

export class NotificationTemplateService {
  async list(tenantId: string): Promise<EffectiveTemplateDto[]> {
    const repository = new NotificationTemplateRepository(getTenantScopedClient(tenantId));
    const [overrides, platform] = await Promise.all([repository.listOverrides(tenantId), prisma.emailTemplate.findMany()]);
    const byType = new Map(overrides.map((o) => [o.type, o]));
    const platformByKey = new Map(platform.map((p) => [p.key, p]));
    return Object.values(DEFAULT_TEMPLATES).map((def) => toEffective(def, byType.get(def.type) ?? null, platformText(platformByKey.get(def.type))));
  }

  async update(
    tenantId: string,
    type: NotificationTemplateType,
    input: { channels: TenantNotificationChannel[]; titleTemplate: string; bodyTemplate: string; isActive: boolean },
    actor: IamActor,
  ): Promise<EffectiveTemplateDto> {
    const before = await this.getEffective(tenantId, type);
    const textChanged = input.titleTemplate !== before.titleTemplate || input.bodyTemplate !== before.bodyTemplate;
    // Only new text is checked: a gym must still be able to switch off a message whose old text has a typo in it.
    if (textChanged) {
      const fields = [
        ...findPlaceholderIssues(input.titleTemplate, before.variables).map((message) => ({ field: 'titleTemplate', message })),
        ...findPlaceholderIssues(input.bodyTemplate, before.variables).map((message) => ({ field: 'bodyTemplate', message })),
      ];
      if (fields.length) throw new ValidationError(fields[0]!.message, { fields });
    }
    // Saving the default text unchanged (e.g. only a channel was switched) keeps the gym following the platform default.
    const followsDefault = input.titleTemplate === before.defaultTitle && input.bodyTemplate === before.defaultBody;
    await new NotificationTemplateRepository(getTenantScopedClient(tenantId)).upsert(tenantId, type, {
      channels: before.alwaysOn ? before.channels : input.channels,
      isActive: before.alwaysOn ? true : input.isActive,
      titleTemplate: followsDefault ? null : input.titleTemplate,
      bodyTemplate: followsDefault ? null : input.bodyTemplate,
    });
    const after = await this.getEffective(tenantId, type);
    await this.audit(tenantId, actor, 'notification_template.updated', type, before, after);
    return after;
  }

  /** Back to the platform default text. The gym's channels and on/off are separate choices and stay. */
  async reset(tenantId: string, type: NotificationTemplateType, actor: IamActor): Promise<EffectiveTemplateDto> {
    const before = await this.getEffective(tenantId, type);
    await new NotificationTemplateRepository(getTenantScopedClient(tenantId)).clearText(tenantId, type);
    const after = await this.getEffective(tenantId, type);
    await this.audit(tenantId, actor, 'notification_template.reset', type, before, after);
    return after;
  }

  /** Gym override -> super admin default -> built-in text. */
  async getEffective(tenantId: string, type: NotificationTemplateType): Promise<EffectiveTemplateDto> {
    const repository = new NotificationTemplateRepository(getTenantScopedClient(tenantId));
    const [override, platform] = await Promise.all([repository.findOverride(tenantId, type), prisma.emailTemplate.findUnique({ where: { key: type } })]);
    return toEffective(DEFAULT_TEMPLATES[type], override, platformText(platform));
  }

  /** Subject + opening text for an email with its own detailed layout, or undefined while nobody reworded it (the layout keeps its built-in wording). */
  async emailCopy(tenantId: string, type: NotificationTemplateType, vars: Record<string, string>): Promise<EmailCopy | undefined> {
    const t = await this.getEffective(tenantId, type);
    if (t.textSource === 'BUILT_IN') return undefined;
    return { subject: singleLine(renderTemplate(t.titleTemplate, vars)), message: renderTemplate(t.bodyTemplate, vars) };
  }

  /** Same for the security emails only the super admin can reword. */
  async platformEmailCopy(key: PlatformOnlyEmailKey, vars: Record<string, string>): Promise<EmailCopy | undefined> {
    const row = platformText(await prisma.emailTemplate.findUnique({ where: { key } }));
    return row ? { subject: singleLine(renderTemplate(row.subject, vars)), message: renderTemplate(row.body, vars) } : undefined;
  }

  private async audit(tenantId: string, actor: IamActor, action: string, type: string, before: EffectiveTemplateDto, after: EffectiveTemplateDto): Promise<void> {
    const slim = (t: EffectiveTemplateDto) => ({ title: t.titleTemplate, body: t.bodyTemplate, channels: t.channels, isActive: t.isActive, textSource: t.textSource });
    await new AuditLogRepository(getTenantScopedClient(tenantId)).record({
      tenantId,
      actorUserId: actor.userId,
      actorRole: actor.role,
      action,
      entityType: 'notification_template',
      entityId: type,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      after: { from: slim(before), to: slim(after) },
    });
  }
}

export const notificationTemplateService = new NotificationTemplateService();
