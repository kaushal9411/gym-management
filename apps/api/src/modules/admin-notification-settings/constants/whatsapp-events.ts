import { AUTOMATION_KEYS, AUTOMATION_RULES, allowedPlaceholdersFor } from '../../communications/constants/automation-rules';
import { SAMPLE_VARS } from '../../communications/utils/placeholder.util';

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
  /** Variable names a mapping may use, in a sensible display order. Always contains `gymName`, `gymPhone`, `title`, `message` — except the login OTP, which is the code alone. */
  variables: string[];
  /** What to call the template in Meta, the wording to create there, and the category to pick. */
  suggestedName: string;
  /** Named placeholders; empty for LOGIN_OTP, whose wording Meta fixes. */
  suggestedText: string;
  category: WhatsAppCategory;
  /** A sample value per variable — Meta asks for one for each when a template is created. */
  samples: Record<string, string>;
}

export type WhatsAppCategory = 'UTILITY' | 'MARKETING' | 'AUTHENTICATION';

/** Available on every event: the gym's name and phone (filled by `prepareWhatsAppTemplate`) and the fully rendered title / body the gym's own template text produced. */
export const COMMON_WHATSAPP_VARS = ['gymName', 'gymPhone', 'title', 'message'] as const;

/** Aliases `buildMemberVars` always provides for automations/campaigns. */
const MEMBER_ALIASES = ['memberName', 'tenantName', 'amount'];

/**
 * Meta takes "account", "password" or "your ID is ..." for a login code and refuses the Utility category: keep them out.
 * It also refuses a text with too few words for its variables: 2 per variable was refused, 2.7 accepted.
 * Suggested Meta template per message type: [name, text, category]. Each names the gym and gives its phone number, and
 * is created with an IMAGE header for the gym's logo (except LOGIN_OTP).
 * PAYMENT_SUCCESS's amount arrives without a currency sign; every other amount includes it.
 */
const SUGGESTED: Record<string, readonly [string, string, WhatsAppCategory]> = {
  WELCOME_MESSAGE: ['welcome_member', 'Hi {{memberName}}, your registration at {{gymName}} is complete. You can see your plan, payments and attendance in the gym app. For help, call {{gymPhone}} during gym hours.', 'UTILITY'],
  MEMBERSHIP_RENEWAL: ['membership_renewed', 'Hi {{memberName}}, your {{planName}} membership at {{gymName}} has been renewed and is valid until {{endDate}}. For help, call {{gymPhone}}. Thank you!', 'UTILITY'],
  PAYMENT_SUCCESS: ['payment_received', 'Hi {{memberName}}, we have received your payment of ₹{{amount}} at {{gymName}}. Receipt no: {{paymentNumber}}. For help, call {{gymPhone}}. Thank you!', 'UTILITY'],
  WORKOUT_ASSIGNMENT: ['workout_assigned', 'Hi {{memberName}}, your new workout plan {{planName}} at {{gymName}} is ready. Open the app to see it. For help, call {{gymPhone}}. Thank you!', 'UTILITY'],
  DIET_ASSIGNMENT: ['diet_assigned', 'Hi {{memberName}}, your new diet plan {{planName}} at {{gymName}} is ready. Open the app to see it. For help, call {{gymPhone}}. Thank you!', 'UTILITY'],
  ATTENDANCE_CONFIRMATION: ['attendance_update', 'Hi {{memberName}}, this is to let you know that you {{direction}} at {{gymName}} at {{time}}. You can see your full attendance history in the gym app at any time. For help, call {{gymPhone}}. Thank you!', 'UTILITY'],
  INVOICE_SENT: ['invoice_sent', 'Hi {{memberName}}, here is your invoice {{invoiceNumber}} from {{gymName}} for {{amount}}, due on {{dueDate}}. Open the app to view it. For help, call {{gymPhone}}. Thank you!', 'UTILITY'],
  PORTAL_INVITE: ['member_invite', 'Hi {{memberName}}, {{gymName}} has added you to its member app. Open {{link}} to set up the app and see your plan, payments and attendance. For help, call {{gymPhone}} during gym hours.', 'UTILITY'],
  STAFF_INVITE: ['staff_invite', 'Hi {{staffName}}, {{gymName}} has added you to its team as {{roleName}}. Open {{link}} to set up your staff app. For help, call {{gymPhone}} during gym hours.', 'UTILITY'],
  MEMBERSHIP_EXPIRING: ['membership_expiring', 'Hi {{firstName}}, your {{planName}} membership at {{gymName}} ends on {{endDate}} ({{daysLeft}} days left). You can renew at the front desk or in the app. For help, call {{gymPhone}}. Thank you!', 'UTILITY'],
  MEMBERSHIP_EXPIRED: ['membership_expired', 'Hi {{firstName}}, your {{planName}} membership at {{gymName}} ended on {{endDate}}. You can renew at the front desk or in the app. For help, call {{gymPhone}}. Thank you!', 'UTILITY'],
  PAYMENT_OVERDUE: ['payment_overdue', 'Hi {{firstName}}, invoice {{invoiceNumber}} of {{amountDue}} at {{gymName}} was due on {{dueDate}} and is still unpaid. Please pay in the app or at the front desk. For help, call {{gymPhone}}. Thank you!', 'UTILITY'],
  INVOICE_DUE_SOON: ['invoice_due', 'Hi {{firstName}}, invoice {{invoiceNumber}} of {{amountDue}} at {{gymName}} is due on {{dueDate}}. You can pay in the app or at the front desk. For help, call {{gymPhone}}. Thank you!', 'UTILITY'],
  PAYMENT_FAILED: ['payment_failed', 'Hi {{memberName}}, your recent payment at {{gymName}} could not be processed. Please try again in the app or at the front desk. For help, call {{gymPhone}}. Thank you!', 'UTILITY'],
  CLASS_REMINDER: ['class_reminder', 'Hi {{firstName}}, this is a reminder for your class {{className}} at {{gymName}}. It starts on {{classDate}} at {{classTime}}. Please arrive a few minutes early. You can see your class booking in the gym app. For help, call {{gymPhone}}. Thank you!', 'UTILITY'],
  CLASS_SCHEDULED_OR_CHANGED: ['class_update', 'Class update from {{gymName}}: {{message}} Please check the timetable in the app. For help, call {{gymPhone}}. Thank you!', 'UTILITY'],
  BIRTHDAY: ['birthday_wishes', 'Happy birthday, {{firstName}}! Best wishes from everyone at {{gymName}}. See you at the gym. You can reach us on {{gymPhone}} any time.', 'MARKETING'],
  WE_MISS_YOU: ['we_miss_you', 'Hi {{firstName}}, we have not seen you at {{gymName}} for a while. Come back this week and keep your progress going! To talk to us, call {{gymPhone}}. Thank you!', 'MARKETING'],
  CAMPAIGN: ['gym_update', 'Update from {{gymName}}: {{message}} For any questions, call {{gymPhone}}. Thank you!', 'MARKETING'],
  LOGIN_OTP: ['login_otp', '', 'AUTHENTICATION'],
};

/** Sample values for Meta's review form and for previews; shared names come from the campaign previews. */
const SAMPLES: Record<string, string> = {
  ...SAMPLE_VARS,
  gymName: 'Iron House Gym',
  gymPhone: '98765 43210',
  tenantName: 'Iron House Gym',
  title: 'Holiday timings',
  message: 'The gym opens at 7 am this Sunday.',
  paymentNumber: 'PAY-0012',
  time: '6:30 pm',
  direction: 'checked in',
  invoiceStatus: 'UNPAID',
  link: 'https://example.com/portal/activate/abc123',
  staffName: 'Rahul Sharma',
  roleName: 'Trainer',
  code: '482913',
};

/** Where the shared sample would not fit the message. */
const EVENT_SAMPLES: Record<string, Record<string, string>> = {
  PAYMENT_SUCCESS: { amount: '1000.00' },
  WORKOUT_ASSIGNMENT: { planName: 'Muscle Gain' },
  DIET_ASSIGNMENT: { planName: 'High Protein' },
};

type EventBase = Pick<WhatsAppEventDef, 'key' | 'label' | 'group' | 'variables'>;

const EVENT_DEFS: Array<Omit<EventBase, 'variables'> & { vars: string[] }> = [
  { key: 'WELCOME_MESSAGE', label: 'Welcome message (new member)', group: 'event', vars: ['memberName', 'memberCode'] },
  { key: 'MEMBERSHIP_RENEWAL', label: 'Membership renewed', group: 'event', vars: ['memberName', 'planName', 'endDate'] },
  { key: 'PAYMENT_SUCCESS', label: 'Payment received (receipt)', group: 'event', vars: ['memberName', 'amount', 'paymentNumber'] },
  { key: 'WORKOUT_ASSIGNMENT', label: 'Workout plan assigned', group: 'event', vars: ['memberName', 'planName'] },
  { key: 'DIET_ASSIGNMENT', label: 'Diet plan assigned', group: 'event', vars: ['memberName', 'planName'] },
  { key: 'ATTENDANCE_CONFIRMATION', label: 'Check-in / check-out confirmation', group: 'event', vars: ['memberName', 'time', 'direction'] },
  { key: 'INVOICE_SENT', label: 'Invoice sent to member', group: 'event', vars: ['memberName', 'invoiceNumber', 'amount', 'dueDate', 'invoiceStatus'] },
  { key: 'PORTAL_INVITE', label: 'Member app / portal invite', group: 'event', vars: ['memberName', 'link'] },
  { key: 'STAFF_INVITE', label: 'Staff invite (set your password)', group: 'event', vars: ['staffName', 'roleName', 'link'] },
];

/** Login / verification codes. Meta only allows codes in AUTHENTICATION templates, whose text is fixed: the code is the single variable. */
export const LOGIN_OTP_WHATSAPP_EVENT = 'LOGIN_OTP';

function uniq(values: string[]): string[] {
  return [...new Set(values)];
}

function build(): WhatsAppEventDef[] {
  const out: EventBase[] = EVENT_DEFS.map((d) => ({ key: d.key, label: d.label, group: d.group, variables: uniq([...COMMON_WHATSAPP_VARS, ...d.vars]) }));
  for (const key of AUTOMATION_KEYS) {
    const def = AUTOMATION_RULES[key];
    // PAYMENT_FAILED also fires directly, the moment a payment fails, with only these values.
    const variables = key === 'PAYMENT_FAILED' ? uniq([...COMMON_WHATSAPP_VARS, 'memberName', 'amount']) : uniq([...COMMON_WHATSAPP_VARS, ...allowedPlaceholdersFor(def), ...MEMBER_ALIASES]);
    const existing = out.find((e) => e.key === key);
    if (existing) {
      existing.variables = uniq([...existing.variables, ...variables]);
      existing.group = 'automation';
      existing.label = `Automation: ${def.label}`;
    } else {
      out.push({ key, label: `Automation: ${def.label}`, group: 'automation', variables });
    }
  }
  out.push({ key: LOGIN_OTP_WHATSAPP_EVENT, label: 'Login OTP (authentication template)', group: 'event', variables: ['code'] });
  out.push({
    key: 'CAMPAIGN',
    label: 'Campaigns & test messages (gym-written text)',
    group: 'campaign',
    variables: uniq([...COMMON_WHATSAPP_VARS, 'firstName', 'lastName', 'memberCode', 'planName', 'endDate', 'amountDue', ...MEMBER_ALIASES]),
  });
  return out.map((e) => {
    const [suggestedName, suggestedText, category] = SUGGESTED[e.key]!;
    const sample = (v: string) => EVENT_SAMPLES[e.key]?.[v] ?? SAMPLES[v] ?? 'Sample';
    return { ...e, suggestedName, suggestedText, category, samples: Object.fromEntries(e.variables.map((v) => [v, sample(v)])) };
  });
}

export const WHATSAPP_EVENTS: readonly WhatsAppEventDef[] = build();

export const WHATSAPP_EVENT_KEYS: readonly string[] = WHATSAPP_EVENTS.map((e) => e.key);

export function whatsappEventDef(key: string): WhatsAppEventDef | undefined {
  return WHATSAPP_EVENTS.find((e) => e.key === key);
}

/** The free-text / test-send key. */
export const CAMPAIGN_WHATSAPP_EVENT = 'CAMPAIGN';

/** Built around free text the gym typed elsewhere, so a template for them must carry it. */
const MESSAGE_EVENTS = ['CAMPAIGN', 'CLASS_SCHEDULED_OR_CHANGED'];

/** Message types a gym may word itself — everything except login codes, whose text Meta fixes. */
export const GYM_WHATSAPP_EVENTS: readonly WhatsAppEventDef[] = WHATSAPP_EVENTS.filter((e) => e.key !== LOGIN_OTP_WHATSAPP_EVENT);

/** Variables offered to a gym: no internal `title` / aliases, and `message` only where the message is the point. */
export function gymWhatsAppVariables(def: WhatsAppEventDef): string[] {
  return def.variables.filter((v) => v !== 'title' && v !== 'tenantName' && (v !== 'message' || MESSAGE_EVENTS.includes(def.key)));
}

/** Without these the message would be useless (no gym name, an invite without its link, an announcement without its text). */
export function requiredWhatsAppVariables(def: WhatsAppEventDef): string[] {
  return ['gymName', ...(def.variables.includes('link') ? ['link'] : []), ...(MESSAGE_EVENTS.includes(def.key) ? ['message'] : [])];
}

/** A gym's own wording must also carry its phone number, like every default template does. */
export function requiredGymWhatsAppVariables(def: WhatsAppEventDef): string[] {
  return [...requiredWhatsAppVariables(def), 'gymPhone'];
}
