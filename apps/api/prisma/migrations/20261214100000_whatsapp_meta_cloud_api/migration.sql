-- WhatsApp moves from Kaleyra to Meta's WhatsApp Cloud API (Kaleyra stays for SMS only).
--
-- 1. platform_notification_credentials (platform-level singleton, no RLS): Meta WhatsApp fields + the template
--    mapping; the Kaleyra WhatsApp sender number column is dropped (nothing else references it - the SMS columns
--    are untouched, so no other data is lost).
-- 2. notification_delivery_logs (tenant-scoped, already ENABLE+FORCE RLS with the `tenant_isolation` policy from
--    20261006120100): two nullable columns for Meta's delivery/read status webhook + an index on provider_ref (the
--    stored wamid the webhook matches on). RLS is table-level, so the existing policy already covers the new columns.

ALTER TABLE "platform_notification_credentials"
  ADD COLUMN "meta_wa_enabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "meta_wa_phone_number_id" TEXT,
  ADD COLUMN "meta_wa_waba_id" TEXT,
  ADD COLUMN "meta_wa_access_token_encrypted" TEXT,
  ADD COLUMN "meta_wa_app_secret_encrypted" TEXT,
  ADD COLUMN "meta_wa_verify_token" TEXT,
  ADD COLUMN "meta_wa_graph_version" TEXT,
  ADD COLUMN "meta_wa_templates" JSONB NOT NULL DEFAULT '[]';

ALTER TABLE "platform_notification_credentials" DROP COLUMN IF EXISTS "kaleyra_whatsapp_number";

ALTER TABLE "notification_delivery_logs"
  ADD COLUMN "provider_status" VARCHAR(20),
  ADD COLUMN "provider_status_at" TIMESTAMP(3);

CREATE INDEX "notification_delivery_logs_provider_ref_idx" ON "notification_delivery_logs"("provider_ref");
