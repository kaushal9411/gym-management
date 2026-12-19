-- Super-admin default email texts (email_templates was an unused catalogue until now: it stores plain text, not HTML).
ALTER TABLE "email_templates" RENAME COLUMN "body_html" TO "body";

-- Three directly-sent emails become editable message types.
ALTER TYPE "notification_template_type" ADD VALUE IF NOT EXISTS 'INVOICE_SENT';
ALTER TYPE "notification_template_type" ADD VALUE IF NOT EXISTS 'PORTAL_INVITE';
ALTER TYPE "notification_template_type" ADD VALUE IF NOT EXISTS 'STAFF_INVITE';

-- NULL text = follow the platform default. Rows that only ever changed channels / on-off carried a copy of the built-in text.
ALTER TABLE "notification_templates" ALTER COLUMN "title_template" DROP NOT NULL;
ALTER TABLE "notification_templates" ALTER COLUMN "body_template" DROP NOT NULL;
UPDATE "notification_templates" SET "title_template" = NULL, "body_template" = NULL WHERE "type" = 'NEW_MEMBER_REGISTRATION' AND "title_template" = 'New member registered' AND "body_template" = '{{memberName}} ({{memberCode}}) has joined as a new member.';
UPDATE "notification_templates" SET "title_template" = NULL, "body_template" = NULL WHERE "type" = 'WELCOME_MESSAGE' AND "title_template" = 'Welcome to {{tenantName}}, {{memberName}}!' AND "body_template" = 'We''re excited to have you on board. Your member ID is {{memberCode}}. See you at the gym!';
UPDATE "notification_templates" SET "title_template" = NULL, "body_template" = NULL WHERE "type" = 'MEMBERSHIP_EXPIRY' AND "title_template" = '{{memberName}}, your {{planName}} membership {{expiryStatus}}' AND "body_template" = 'Your {{planName}} membership {{expiryStatus}} on {{endDate}}. Visit the front desk to renew and keep your access uninterrupted.';
UPDATE "notification_templates" SET "title_template" = NULL, "body_template" = NULL WHERE "type" = 'MEMBERSHIP_RENEWAL' AND "title_template" = 'Membership renewed' AND "body_template" = 'Your {{planName}} membership has been renewed and is now valid through {{endDate}}.';
UPDATE "notification_templates" SET "title_template" = NULL, "body_template" = NULL WHERE "type" = 'PAYMENT_SUCCESS' AND "title_template" = 'Payment received' AND "body_template" = 'We received your payment of {{amount}} (receipt {{paymentNumber}}). Thank you!';
UPDATE "notification_templates" SET "title_template" = NULL, "body_template" = NULL WHERE "type" = 'PAYMENT_FAILED' AND "title_template" = 'Payment failed' AND "body_template" = 'Your payment of {{amount}} could not be processed. Please contact the front desk to resolve this.';
UPDATE "notification_templates" SET "title_template" = NULL, "body_template" = NULL WHERE "type" = 'ATTENDANCE_CONFIRMATION' AND "title_template" = '{{memberName}} {{direction}}' AND "body_template" = '{{memberName}} {{direction}} at {{time}}.';
UPDATE "notification_templates" SET "title_template" = NULL, "body_template" = NULL WHERE "type" = 'WORKOUT_ASSIGNMENT' AND "title_template" = 'Workout plan assigned' AND "body_template" = '{{memberName}} was assigned the "{{planName}}" workout plan.';
UPDATE "notification_templates" SET "title_template" = NULL, "body_template" = NULL WHERE "type" = 'DIET_ASSIGNMENT' AND "title_template" = 'Diet plan assigned' AND "body_template" = '{{memberName}} was assigned the "{{planName}}" diet plan.';
UPDATE "notification_templates" SET "title_template" = NULL, "body_template" = NULL WHERE "type" = 'BIRTHDAY_WISHES' AND "title_template" = 'Happy Birthday, {{memberName}}!' AND "body_template" = 'Wishing you a fantastic birthday from all of us. See you at the gym!';
UPDATE "notification_templates" SET "title_template" = NULL, "body_template" = NULL WHERE "type" = 'PAYMENT_OVERDUE' AND "title_template" = 'Payment overdue: {{amountDue}}' AND "body_template" = 'Hi {{firstName}}, invoice {{invoiceNumber}} of {{amountDue}} was due on {{dueDate}}. Please pay in the app or at the front desk.';
UPDATE "notification_templates" SET "title_template" = NULL, "body_template" = NULL WHERE "type" = 'INVOICE_DUE_SOON' AND "title_template" = 'Payment due {{dueDate}}' AND "body_template" = 'Hi {{firstName}}, invoice {{invoiceNumber}} of {{amountDue}} is due on {{dueDate}}. You can pay in the app or at the front desk.';
UPDATE "notification_templates" SET "title_template" = NULL, "body_template" = NULL WHERE "type" = 'CLASS_REMINDER' AND "title_template" = 'Class reminder: {{className}}' AND "body_template" = 'Hi {{firstName}}, {{className}} starts on {{classDate}} at {{classTime}}. See you there!';
UPDATE "notification_templates" SET "title_template" = NULL, "body_template" = NULL WHERE "type" = 'CLASS_SCHEDULED_OR_CHANGED' AND "title_template" = 'Class update: {{className}}' AND "body_template" = 'Hi {{firstName}}, there is an update to {{className}}. Open the app to see the latest timetable.';
UPDATE "notification_templates" SET "title_template" = NULL, "body_template" = NULL WHERE "type" = 'WE_MISS_YOU' AND "title_template" = 'We miss you, {{firstName}}' AND "body_template" = 'It has been a while since your last visit to {{gymName}}. Come back this week and keep your streak going!';

-- A gym's own WhatsApp wording, approved by the super admin once Meta has approved it.
CREATE TYPE "tenant_whatsapp_template_status" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'REPLACED');

CREATE TABLE "tenant_whatsapp_templates" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "event_key" VARCHAR(40) NOT NULL,
    "body_text" TEXT NOT NULL,
    "status" "tenant_whatsapp_template_status" NOT NULL DEFAULT 'PENDING',
    "template_name" VARCHAR(512),
    "language_code" VARCHAR(10),
    "review_note" VARCHAR(500),
    "submitted_by" UUID,
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tenant_whatsapp_templates_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "tenant_whatsapp_templates_tenant_id_event_key_status_idx" ON "tenant_whatsapp_templates"("tenant_id", "event_key", "status");
CREATE INDEX "tenant_whatsapp_templates_status_created_at_idx" ON "tenant_whatsapp_templates"("status", "created_at");
CREATE UNIQUE INDEX "tenant_whatsapp_templates_one_pending" ON "tenant_whatsapp_templates"("tenant_id", "event_key") WHERE "status" = 'PENDING';
CREATE UNIQUE INDEX "tenant_whatsapp_templates_one_approved" ON "tenant_whatsapp_templates"("tenant_id", "event_key") WHERE "status" = 'APPROVED';
ALTER TABLE "tenant_whatsapp_templates" ADD CONSTRAINT "tenant_whatsapp_templates_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "tenant_whatsapp_templates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tenant_whatsapp_templates" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "tenant_whatsapp_templates"
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid);
