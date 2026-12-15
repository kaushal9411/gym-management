import { AUTOMATION_KEYS, AUTOMATION_RULES, allowedPlaceholdersFor } from '../../communications/constants/automation-rules';

/**
 * Every WhatsApp-capable message the app sends, keyed the way the senders know it:
 *  - legacy notification events fired by `notification-trigger.service.ts#fireTemplated` (key = `NotificationTemplateType`),
 *  - communications automations (key = `AutomationRuleKey`; `PAYMENT_FAILED` is shared by both),
 *  - `CAMPAIGN` — gym-composed bulk messages AND the staff "send test" button (free text the gym wrote).
 *
 * Meta only delivers business-initiated WhatsApp messages as APPROVED TEMPLATES, so the super admin maps each key to a
 * template + the ordered variables that fill its `{{1}}`, `{{2}}`, ... An unmapped key is never sent as free text — the
 * WhatsApp copy is skipped with a recorded reason (see `channel-sender.service.ts#gateAndEnqueue`).
 */
export interface WhatsAppEventDef {
  key: string;
  label: string;
  group: 'event' | 'automation' | 'campaign';
  /** Variable names a mapping may use, in a sensible display order. Always contains `gymName`, `title`, `message`. */
  variables: string[];
}

/** Available on every event: the gym's name and the fully rendered title / body the gym's own template text produced. */
export const COMMON_WHATSAPP_VARS = ['gymName', 'title', 'message'] as const;

/** Aliases `buildMemberVars` always provides for automations/campaigns. */
const MEMBER_ALIASES = ['memberName', 'tenantName', 'amount'];

const EVENT_DEFS: Array<Omit<WhatsAppEventDef, 'variables'> & { vars: string[] }> = [
  { key: 'WELCOME_MESSAGE', label: 'Welcome message (new member)', group: 'event', vars: ['memberName', 'memberCode'] },
  { key: 'MEMBERSHIP_RENEWAL', label: 'Membership renewed', group: 'event', vars: ['memberName', 'planName', 'endDate'] },
  { key: 'MEMBERSHIP_EXPIRY', label: 'Membership expiry (legacy reminder)', group: 'event', vars: ['memberName', 'planName', 'endDate', 'expiryStatus'] },
  { key: 'PAYMENT_SUCCESS', label: 'Payment received (receipt)', group: 'event', vars: ['memberName', 'amount', 'paymentNumber'] },
  { key: 'WORKOUT_ASSIGNMENT', label: 'Workout plan assigned', group: 'event', vars: ['memberName', 'planName'] },
  { key: 'DIET_ASSIGNMENT', label: 'Diet plan assigned', group: 'event', vars: ['memberName', 'planName'] },
  { key: 'ATTENDANCE_CONFIRMATION', label: 'Check-in / check-out confirmation', group: 'event', vars: ['memberName', 'time', 'direction'] },
  { key: 'BIRTHDAY_WISHES', label: 'Birthday wishes (legacy)', group: 'event', vars: ['memberName'] },
];

function uniq(values: string[]): string[] {
  return [...new Set(values)];
}

function build(): WhatsAppEventDef[] {
  const out: WhatsAppEventDef[] = EVENT_DEFS.map((d) => ({ key: d.key, label: d.label, group: d.group, variables: uniq([...COMMON_WHATSAPP_VARS, ...d.vars]) }));
  for (const key of AUTOMATION_KEYS) {
    const def = AUTOMATION_RULES[key];
    const variables = uniq([...COMMON_WHATSAPP_VARS, ...allowedPlaceholdersFor(def), ...MEMBER_ALIASES]);
    const existing = out.find((e) => e.key === key);
    if (existing) {
      existing.variables = uniq([...existing.variables, ...variables]);
      existing.group = 'automation';
      existing.label = `Automation: ${def.label}`;
    } else {
      out.push({ key, label: `Automation: ${def.label}`, group: 'automation', variables });
    }
  }
  // PAYMENT_FAILED is also fired directly (legacy event) with memberName/amount — both already in the alias set.
  out.push({
    key: 'CAMPAIGN',
    label: 'Campaigns & test messages (gym-written text)',
    group: 'campaign',
    variables: uniq([...COMMON_WHATSAPP_VARS, 'firstName', 'lastName', 'memberCode', 'planName', 'endDate', 'amountDue', ...MEMBER_ALIASES]),
  });
  return out;
}

export const WHATSAPP_EVENTS: readonly WhatsAppEventDef[] = build();

export const WHATSAPP_EVENT_KEYS: readonly string[] = WHATSAPP_EVENTS.map((e) => e.key);

export function whatsappEventDef(key: string): WhatsAppEventDef | undefined {
  return WHATSAPP_EVENTS.find((e) => e.key === key);
}

/** The free-text / test-send key. */
export const CAMPAIGN_WHATSAPP_EVENT = 'CAMPAIGN';
