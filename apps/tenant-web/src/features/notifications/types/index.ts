export type NotificationCategory =
  | 'ANNOUNCEMENT'
  | 'SYSTEM'
  | 'SUBSCRIPTION'
  | 'GENERAL'
  | 'MEMBER'
  | 'MEMBERSHIP'
  | 'PAYMENT'
  | 'ATTENDANCE'
  | 'WORKOUT'
  | 'DIET'
  | 'STAFF';

export interface TenantNotification {
  id: string;
  category: NotificationCategory;
  title: string;
  body: string;
  sourceNotificationId: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationListParams {
  unreadOnly?: boolean;
  page?: number;
  limit?: number;
  category?: NotificationCategory;
  search?: string;
}

export interface NotificationListResult {
  items: TenantNotification[];
  unreadCount: number;
  /** Tab counts for the current category/search filters (ignores `unreadOnly`). Absent until the API supports it. */
  counts?: { all: number; unread: number };
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface CreateNotificationInput {
  category: NotificationCategory;
  title: string;
  body: string;
}

export type NotificationChannel = 'IN_APP' | 'EMAIL' | 'PUSH' | 'SMS' | 'WHATSAPP';

export type NotificationTemplateType =
  | 'MEMBERSHIP_EXPIRY'
  | 'PAYMENT_SUCCESS'
  | 'PAYMENT_FAILED'
  | 'MEMBERSHIP_RENEWAL'
  | 'NEW_MEMBER_REGISTRATION'
  | 'ATTENDANCE_CONFIRMATION'
  | 'WORKOUT_ASSIGNMENT'
  | 'DIET_ASSIGNMENT'
  | 'WELCOME_MESSAGE'
  | 'BIRTHDAY_WISHES'
  | 'PAYMENT_OVERDUE'
  | 'INVOICE_DUE_SOON'
  | 'CLASS_REMINDER'
  | 'CLASS_SCHEDULED_OR_CHANGED'
  | 'WE_MISS_YOU'
  | 'INVOICE_SENT'
  | 'PORTAL_INVITE'
  | 'STAFF_INVITE';

/** Whose wording is in use: the gym's own, the platform admin's default, or the built-in fallback. */
export type TemplateTextSource = 'GYM' | 'PLATFORM' | 'BUILT_IN';

export interface NotificationTemplate {
  type: NotificationTemplateType;
  label: string;
  description: string;
  channels: NotificationChannel[];
  titleTemplate: string;
  bodyTemplate: string;
  isActive: boolean;
  isCustomized: boolean;
  textSource: TemplateTextSource;
  /** Text that applies if the gym resets this template. */
  defaultTitle: string;
  defaultBody: string;
  /** Placeholder names allowed in the title and body. */
  variables: string[];
  /** Only the text can change: no on/off switch, no channel choice. */
  alwaysOn: boolean;
}

export interface UpdateNotificationTemplateInput {
  channels: NotificationChannel[];
  titleTemplate: string;
  bodyTemplate: string;
  isActive: boolean;
}

export interface WhatsAppTemplateVariable {
  name: string;
  sample: string;
}

export interface WhatsAppTemplateRequest {
  id: string;
  status: 'PENDING' | 'REJECTED';
  bodyText: string;
  submittedAt: string;
  reviewNote: string | null;
}

export interface WhatsAppTemplateItem {
  eventKey: string;
  label: string;
  group: 'event' | 'automation' | 'campaign';
  variables: WhatsAppTemplateVariable[];
  requiredVariables: string[];
  defaultText: string;
  currentText: string | null;
  /** NONE = the platform has no approved template yet, so nothing is sent. */
  currentSource: 'GYM' | 'PLATFORM' | 'NONE';
  approvedAt: string | null;
  request: WhatsAppTemplateRequest | null;
}

export interface WhatsAppTemplateList {
  channelEnabled: boolean;
  channelReason: string | null;
  /** GYM = the gym's own switch (Gym Settings); PLATFORM = only FitCloud can turn it on. */
  channelOffBy: 'PLATFORM' | 'GYM' | null;
  hasLogo: boolean;
  hasPhone: boolean;
  items: WhatsAppTemplateItem[];
}

export type MessageLogChannel = 'EMAIL' | 'SMS' | 'WHATSAPP';
export type MessageLogStatus = 'SENT' | 'FAILED' | 'SKIPPED_DISABLED' | 'SKIPPED_QUOTA';

export interface MessageLogItem {
  id: string;
  channel: MessageLogChannel;
  recipient: string;
  subject: string | null;
  content: string;
  status: MessageLogStatus;
  providerRef: string | null;
  errorMessage: string | null;
  createdAt: string;
}

export interface MessageLogListParams {
  channel?: MessageLogChannel;
  status?: MessageLogStatus;
  page?: number;
  limit?: number;
}

export interface MessageLogListResult {
  items: MessageLogItem[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface NotificationStatsParams {
  dateFrom: string;
  dateTo: string;
}

interface StatsRange {
  from: string;
  to: string;
}

export interface NotificationStats {
  range: StatsRange;
  previousRange: StatsRange;
  kpis: {
    total: { value: number; previous: number };
    unread: { value: number };
    read: { value: number; previous: number };
    /** 0..1 */
    readRate: { value: number; previous: number };
  };
  daily: Array<{ date: string; total: number; read: number; previousTotal: number }>;
  categories: Array<{ category: NotificationCategory; count: number; unread: number; previousCount: number }>;
  hourly: Array<{ hour: number; count: number }>;
}
