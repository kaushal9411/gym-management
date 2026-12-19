import type { TenantWhatsAppTemplate } from '@prisma/client';

import { NotFoundError, ValidationError } from '../../../core/errors/app-error';
import { getTenantScopedClient, type TenantScopedPrisma } from '../../../infrastructure/database/tenant-scoped-client';
import { loadEmailBranding } from '../../../infrastructure/mail/branding';
import { GYM_WHATSAPP_EVENTS, gymWhatsAppVariables, requiredGymWhatsAppVariables, type WhatsAppEventDef } from '../../admin-notification-settings/constants/whatsapp-events';
import { resolveWhatsAppConfig } from '../../admin-notification-settings/services/whatsapp-config.service';
import { normaliseTemplateText, templateTextIssues, type WhatsAppTemplateMapping } from '../../admin-notification-settings/utils/whatsapp-template.util';
import { AuditLogRepository } from '../../authentication/repositories/audit-log.repository';
import type { IamActor } from '../../authentication/utils/actor.util';
import { getChannelStates } from '../../communications/services/channel-state.service';

export interface GymWhatsAppTemplateDto {
  eventKey: string;
  label: string;
  group: WhatsAppEventDef['group'];
  variables: Array<{ name: string; sample: string }>;
  requiredVariables: string[];
  /** The platform default's wording (or the suggested one while the platform has none). */
  defaultText: string;
  /** What members get today; null = nothing is sent yet, or an older platform template whose wording was never entered. */
  currentText: string | null;
  currentSource: 'GYM' | 'PLATFORM' | 'NONE';
  approvedAt: string | null;
  request: { id: string; status: 'PENDING' | 'REJECTED'; bodyText: string; submittedAt: string; reviewNote: string | null } | null;
}

const CHANNEL_OFF: Record<string, string> = {
  disabled_platform: 'WhatsApp is not switched on for your gym yet. Contact FitCloud support to enable it.',
  disabled_tenant: 'WhatsApp messages are turned off in Gym Settings.',
};

function eventOrThrow(eventKey: string): WhatsAppEventDef {
  const def = GYM_WHATSAPP_EVENTS.find((e) => e.key === eventKey);
  if (!def) throw new NotFoundError('This message type does not exist.');
  return def;
}

/**
 * A gym's own WhatsApp wording. Meta only delivers approved templates, so nothing here changes what is sent by itself:
 * a submission waits for the super admin (`AdminWhatsAppRequestService`), and until it is approved the gym keeps sending
 * what it sent before. Going back to the platform default is immediate.
 */
export class TenantWhatsAppTemplateService {
  private readonly db: TenantScopedPrisma;

  constructor(private readonly tenantId: string) {
    this.db = getTenantScopedClient(tenantId);
  }

  /** `hasLogo` / `hasPhone`: false = messages go out with the platform's picture / "the front desk" instead. */
  async list(): Promise<{ channelEnabled: boolean; channelReason: string | null; channelOffBy: 'PLATFORM' | 'GYM' | null; hasLogo: boolean; hasPhone: boolean; items: GymWhatsAppTemplateDto[] }> {
    const [rows, config, states, branding] = await Promise.all([this.openRows(), resolveWhatsAppConfig(), getChannelStates(this.tenantId), loadEmailBranding(this.tenantId)]);
    const { enabled, disabledReason } = states.WHATSAPP;
    return {
      channelEnabled: enabled,
      channelReason: enabled ? null : (CHANNEL_OFF[disabledReason ?? ''] ?? 'WhatsApp is off for this gym.'),
      channelOffBy: enabled ? null : disabledReason === 'disabled_tenant' ? 'GYM' : 'PLATFORM',
      hasLogo: Boolean(branding.logoUrl),
      hasPhone: Boolean(branding.supportPhone),
      items: GYM_WHATSAPP_EVENTS.map((def) => this.toDto(def, rows, config.templates)),
    };
  }

  async submit(eventKey: string, rawText: string, actor: IamActor): Promise<GymWhatsAppTemplateDto> {
    const def = eventOrThrow(eventKey);
    const bodyText = normaliseTemplateText(rawText);
    const issues = templateTextIssues(bodyText, gymWhatsAppVariables(def), requiredGymWhatsAppVariables(def));
    const current = await this.one(def);
    if (!issues.length && current.currentText === bodyText) issues.push('This is already the message your members get.');
    if (issues.length) throw new ValidationError(issues[0]!, { fields: issues.map((message) => ({ field: 'bodyText', message })) });
    // A new row rather than an edit: the super admin must never approve words that changed after they were read.
    await this.closeOpenRequest(eventKey);
    await this.db.tenantWhatsAppTemplate.create({ data: { tenantId: this.tenantId, eventKey, bodyText, submittedBy: actor.userId } });
    await this.audit(actor, 'whatsapp_template.submitted', eventKey, { bodyText });
    return this.one(def);
  }

  /** Withdraws a pending request, or dismisses a rejected one. */
  async cancelRequest(eventKey: string, actor: IamActor): Promise<GymWhatsAppTemplateDto> {
    const def = eventOrThrow(eventKey);
    if (!(await this.closeOpenRequest(eventKey))) throw new NotFoundError('There is no open request for this message.');
    await this.audit(actor, 'whatsapp_template.request_cancelled', eventKey);
    return this.one(def);
  }

  /** Stop using the gym's own approved template; the platform default is sent from the next message on. */
  async useDefault(eventKey: string, actor: IamActor): Promise<GymWhatsAppTemplateDto> {
    const def = eventOrThrow(eventKey);
    const { count } = await this.db.tenantWhatsAppTemplate.updateMany({ where: { tenantId: this.tenantId, eventKey, status: 'APPROVED' }, data: { status: 'REPLACED' } });
    if (!count) throw new NotFoundError('Your gym already uses the default for this message.');
    await this.audit(actor, 'whatsapp_template.reset', eventKey);
    return this.one(def);
  }

  private async closeOpenRequest(eventKey: string): Promise<number> {
    const { count } = await this.db.tenantWhatsAppTemplate.updateMany({
      where: { tenantId: this.tenantId, eventKey, status: { in: ['PENDING', 'REJECTED'] } },
      data: { status: 'CANCELLED' },
    });
    return count;
  }

  private openRows(eventKey?: string): Promise<TenantWhatsAppTemplate[]> {
    return this.db.tenantWhatsAppTemplate.findMany({ where: { tenantId: this.tenantId, eventKey, status: { in: ['PENDING', 'APPROVED', 'REJECTED'] } }, orderBy: { createdAt: 'desc' } });
  }

  private async one(def: WhatsAppEventDef): Promise<GymWhatsAppTemplateDto> {
    const [rows, config] = await Promise.all([this.openRows(def.key), resolveWhatsAppConfig()]);
    return this.toDto(def, rows, config.templates);
  }

  private toDto(def: WhatsAppEventDef, rows: TenantWhatsAppTemplate[], defaults: WhatsAppTemplateMapping[]): GymWhatsAppTemplateDto {
    const mine = rows.filter((r) => r.eventKey === def.key);
    const approved = mine.find((r) => r.status === 'APPROVED');
    const open = mine.find((r) => r.status === 'PENDING') ?? mine.find((r) => r.status === 'REJECTED');
    const platform = defaults.find((t) => t.eventKey === def.key);
    return {
      eventKey: def.key,
      label: def.label.replace(/^Automation: /, ''),
      group: def.group,
      variables: gymWhatsAppVariables(def).map((name) => ({ name, sample: def.samples[name]! })),
      requiredVariables: requiredGymWhatsAppVariables(def),
      defaultText: platform?.bodyText ?? def.suggestedText,
      currentText: approved?.bodyText ?? platform?.bodyText ?? null,
      currentSource: approved ? 'GYM' : platform ? 'PLATFORM' : 'NONE',
      approvedAt: approved?.reviewedAt?.toISOString() ?? null,
      request: open ? { id: open.id, status: open.status as 'PENDING' | 'REJECTED', bodyText: open.bodyText, submittedAt: open.createdAt.toISOString(), reviewNote: open.reviewNote } : null,
    };
  }

  private async audit(actor: IamActor, action: string, eventKey: string, after?: Record<string, unknown>): Promise<void> {
    await new AuditLogRepository(this.db).record({
      tenantId: this.tenantId,
      actorUserId: actor.userId,
      actorRole: actor.role,
      action,
      entityType: 'tenant_whatsapp_template',
      entityId: eventKey,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      after,
    });
  }
}
