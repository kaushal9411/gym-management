import type { NotificationTemplateType, TenantNotificationChannel } from '@prisma/client';

export interface DefaultTemplate {
  type: NotificationTemplateType;
  label: string;
  description: string;
  channels: TenantNotificationChannel[];
  /** Placeholders the title/body may use — every one of them is filled on every path that sends this type. */
  variables: string[];
  /** Sent because someone pressed a button (invoice, invites): the text can change, channels and on/off cannot. */
  alwaysOn?: boolean;
  titleTemplate: string;
  bodyTemplate: string;
}

/**
 * Built-in texts. Effective text = the gym's own (`NotificationTemplate`) -> the super admin's default
 * (`EmailTemplate`) -> this map, see `NotificationTemplateService#getEffective`.
 * `{{variable}}` placeholders are substituted by `renderTemplate` below.
 */
export const DEFAULT_TEMPLATES: Record<NotificationTemplateType, DefaultTemplate> = {
  NEW_MEMBER_REGISTRATION: {
    type: 'NEW_MEMBER_REGISTRATION',
    label: 'New Member Registration',
    description: 'Sent to staff (in-app) when a new member is registered.',
    channels: ['IN_APP'],
    variables: ['gymName', 'memberName', 'memberCode'],
    titleTemplate: 'New member registered',
    bodyTemplate: '{{memberName}} ({{memberCode}}) has joined as a new member.',
  },
  WELCOME_MESSAGE: {
    type: 'WELCOME_MESSAGE',
    label: 'Welcome Message',
    description: "Emailed and pushed to a new member's own inbox/phone at registration.",
    channels: ['IN_APP', 'EMAIL', 'PUSH', 'WHATSAPP'],
    variables: ['gymName', 'memberName', 'memberCode'],
    titleTemplate: 'Welcome to {{gymName}}, {{memberName}}!',
    bodyTemplate: "We're excited to have you on board. Your member ID is {{memberCode}}. See you at the gym!",
  },
  MEMBERSHIP_EXPIRY: {
    type: 'MEMBERSHIP_EXPIRY',
    label: 'Membership Expiry',
    description: 'Membership expiring soon, or already expired.',
    channels: ['IN_APP', 'EMAIL', 'PUSH', 'WHATSAPP'],
    variables: ['gymName', 'memberName', 'firstName', 'lastName', 'memberCode', 'planName', 'endDate', 'amountDue', 'expiryStatus'],
    titleTemplate: '{{memberName}}, your {{planName}} membership {{expiryStatus}}',
    bodyTemplate: 'Your {{planName}} membership {{expiryStatus}} on {{endDate}}. Visit the front desk to renew and keep your access uninterrupted.',
  },
  MEMBERSHIP_RENEWAL: {
    type: 'MEMBERSHIP_RENEWAL',
    label: 'Membership Renewal',
    description: 'Sent when a membership is successfully renewed.',
    channels: ['IN_APP', 'EMAIL', 'PUSH', 'WHATSAPP'],
    variables: ['gymName', 'memberName', 'planName', 'endDate'],
    titleTemplate: 'Membership renewed',
    bodyTemplate: 'Your {{planName}} membership has been renewed and is now valid through {{endDate}}.',
  },
  PAYMENT_SUCCESS: {
    type: 'PAYMENT_SUCCESS',
    label: 'Payment Success',
    description: 'Sent when a payment is recorded as successful.',
    channels: ['IN_APP', 'EMAIL', 'PUSH', 'WHATSAPP'],
    variables: ['gymName', 'memberName', 'amount', 'paymentNumber'],
    titleTemplate: 'Payment received',
    bodyTemplate: 'We received your payment of {{amount}} (receipt {{paymentNumber}}). Thank you!',
  },
  PAYMENT_FAILED: {
    type: 'PAYMENT_FAILED',
    label: 'Payment Failed',
    description: 'Sent when a payment attempt fails.',
    channels: ['IN_APP', 'EMAIL', 'PUSH', 'WHATSAPP'],
    variables: ['gymName', 'memberName', 'amount'],
    titleTemplate: 'Payment failed',
    bodyTemplate: 'Your payment of {{amount}} could not be processed. Please contact the front desk to resolve this.',
  },
  ATTENDANCE_CONFIRMATION: {
    type: 'ATTENDANCE_CONFIRMATION',
    label: 'Attendance Confirmation',
    description: "Sent to staff (in-app) on member check-in/check-out, and pushed to the member's own phone confirming it.",
    channels: ['IN_APP', 'PUSH'],
    variables: ['gymName', 'memberName', 'direction', 'time'],
    titleTemplate: '{{memberName}} {{direction}}',
    bodyTemplate: '{{memberName}} {{direction}} at {{time}}.',
  },
  WORKOUT_ASSIGNMENT: {
    type: 'WORKOUT_ASSIGNMENT',
    label: 'Workout Assignment',
    description: "Sent when a workout plan is assigned to a member — in-app to staff, pushed to the member's own phone.",
    channels: ['IN_APP', 'PUSH'],
    variables: ['gymName', 'memberName', 'planName'],
    titleTemplate: 'Workout plan assigned',
    bodyTemplate: '{{memberName}} was assigned the "{{planName}}" workout plan.',
  },
  DIET_ASSIGNMENT: {
    type: 'DIET_ASSIGNMENT',
    label: 'Diet Assignment',
    description: "Sent when a diet plan is assigned to a member — in-app to staff, pushed to the member's own phone.",
    channels: ['IN_APP', 'PUSH'],
    variables: ['gymName', 'memberName', 'planName'],
    titleTemplate: 'Diet plan assigned',
    bodyTemplate: '{{memberName}} was assigned the "{{planName}}" diet plan.',
  },
  BIRTHDAY_WISHES: {
    type: 'BIRTHDAY_WISHES',
    label: 'Birthday Wishes',
    description: "Sent automatically every day to members whose birthday it is, via the scheduler's `birthday-wishes` job.",
    channels: ['IN_APP', 'EMAIL', 'PUSH', 'WHATSAPP'],
    variables: ['gymName', 'memberName', 'firstName', 'lastName', 'memberCode'],
    titleTemplate: 'Happy Birthday, {{memberName}}!',
    bodyTemplate: 'Wishing you a fantastic birthday from all of us. See you at the gym!',
  },
  PAYMENT_OVERDUE: {
    type: 'PAYMENT_OVERDUE',
    label: 'Payment Overdue',
    description: 'Sent to members whose invoice is past its due date (Communications automation).',
    channels: ['IN_APP', 'EMAIL', 'PUSH', 'WHATSAPP'],
    variables: ['gymName', 'memberName', 'firstName', 'lastName', 'memberCode', 'planName', 'endDate', 'amountDue', 'invoiceNumber', 'dueDate'],
    titleTemplate: 'Payment overdue: {{amountDue}}',
    bodyTemplate: 'Hi {{firstName}}, invoice {{invoiceNumber}} of {{amountDue}} was due on {{dueDate}}. Please pay in the app or at the front desk.',
  },
  INVOICE_DUE_SOON: {
    type: 'INVOICE_DUE_SOON',
    label: 'Invoice Due Soon',
    description: 'Sent to members shortly before an invoice is due (Communications automation).',
    channels: ['IN_APP', 'EMAIL', 'PUSH', 'WHATSAPP'],
    variables: ['gymName', 'memberName', 'firstName', 'lastName', 'memberCode', 'planName', 'endDate', 'amountDue', 'invoiceNumber', 'dueDate', 'daysLeft'],
    titleTemplate: 'Payment due {{dueDate}}',
    bodyTemplate: 'Hi {{firstName}}, invoice {{invoiceNumber}} of {{amountDue}} is due on {{dueDate}}. You can pay in the app or at the front desk.',
  },
  CLASS_REMINDER: {
    type: 'CLASS_REMINDER',
    label: 'Class Reminder',
    description: 'Sent to booked members before a class starts (Communications automation).',
    channels: ['IN_APP', 'EMAIL', 'PUSH', 'WHATSAPP'],
    variables: ['gymName', 'memberName', 'firstName', 'lastName', 'memberCode', 'className', 'classDate', 'classTime'],
    titleTemplate: 'Class reminder: {{className}}',
    bodyTemplate: 'Hi {{firstName}}, {{className}} starts on {{classDate}} at {{classTime}}. See you there!',
  },
  CLASS_SCHEDULED_OR_CHANGED: {
    type: 'CLASS_SCHEDULED_OR_CHANGED',
    label: 'Class Scheduled or Changed',
    description: 'Sent to members when a class is scheduled or its time changes (Communications automation).',
    channels: ['IN_APP', 'EMAIL', 'PUSH', 'WHATSAPP'],
    variables: ['gymName', 'memberName', 'firstName', 'lastName', 'memberCode', 'className'],
    titleTemplate: 'Class update: {{className}}',
    bodyTemplate: 'Hi {{firstName}}, there is an update to {{className}}. Open the app to see the latest timetable.',
  },
  WE_MISS_YOU: {
    type: 'WE_MISS_YOU',
    label: 'We Miss You',
    description: 'Sent to members who have not visited for a while (Communications automation).',
    channels: ['IN_APP', 'EMAIL', 'PUSH', 'WHATSAPP'],
    variables: ['gymName', 'memberName', 'firstName', 'lastName', 'memberCode', 'planName', 'endDate', 'amountDue', 'daysAway'],
    titleTemplate: 'We miss you, {{firstName}}',
    bodyTemplate: 'It has been a while since your last visit to {{gymName}}. Come back this week and keep your streak going!',
  },
  INVOICE_SENT: {
    type: 'INVOICE_SENT',
    label: 'Invoice Email',
    description: 'Sent when your team emails an invoice to a member. The invoice details are added below your text.',
    channels: ['EMAIL', 'WHATSAPP'],
    variables: ['gymName', 'memberName', 'invoiceNumber', 'amount', 'dueDate'],
    alwaysOn: true,
    titleTemplate: 'Invoice {{invoiceNumber}}',
    bodyTemplate: "Hi {{memberName}}, here's your invoice from {{gymName}}.",
  },
  PORTAL_INVITE: {
    type: 'PORTAL_INVITE',
    label: 'Member App Invite',
    description: 'Invites a member to set a password and use the member app. The button to do it is added below your text.',
    channels: ['EMAIL', 'WHATSAPP'],
    variables: ['gymName', 'memberName'],
    alwaysOn: true,
    titleTemplate: 'Activate your {{gymName}} member portal',
    bodyTemplate: 'Hi {{memberName}}, {{gymName}} has enabled portal access for you. Set a password to get started.',
  },
  STAFF_INVITE: {
    type: 'STAFF_INVITE',
    label: 'Staff Invite',
    description: 'Invites a new staff member to set a password. The button to do it is added below your text.',
    channels: ['EMAIL', 'WHATSAPP'],
    variables: ['gymName', 'inviterName', 'roleName'],
    alwaysOn: true,
    titleTemplate: "You're invited to join {{gymName}}",
    bodyTemplate: '{{inviterName}} invited you to join {{gymName}} as {{roleName}}. Accept to set your password and sign in.',
  },
};

/** Security emails: the super admin may reword them, a gym may not. */
export const PLATFORM_ONLY_EMAILS = {
  LOGIN_OTP: {
    label: 'Login Code',
    description: 'The one-time code for signing in. The code itself is always shown below your text.',
    variables: ['gymName', 'name', 'code', 'minutes'],
    titleTemplate: 'Your verification code: {{code}}',
    bodyTemplate: 'Hi {{name}}, enter this code to continue with {{gymName}}:',
  },
  PASSWORD_RESET: {
    label: 'Password Reset',
    description: 'Sent when someone presses "Forgot password". The reset button is added below your text.',
    variables: ['gymName', 'name'],
    titleTemplate: 'Reset your password',
    bodyTemplate: 'Hi {{name}}, we received a request to reset the password for your {{gymName}} account. Click below to choose a new one.',
  },
} as const;
export type PlatformOnlyEmailKey = keyof typeof PLATFORM_ONLY_EMAILS;

export function renderTemplate(text: string, vars: Record<string, string>): string {
  return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (match, key: string) => vars[key] ?? match);
}
