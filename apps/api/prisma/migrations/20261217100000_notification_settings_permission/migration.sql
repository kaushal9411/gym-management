-- `notification-settings:manage` was only ever added to prisma/seed.ts, and the seed does not run on deploy, so
-- databases created before it (production) had a Notification Providers page that nobody could open (403).
-- Idempotent. SUPER_ADMIN and TECHNICAL_ADMIN get it, the same as the seed does for fresh databases. If the admin
-- roles do not exist yet this inserts the permission only.
INSERT INTO "admin_permissions" ("id", "key", "description") VALUES
  (gen_random_uuid(), 'notification-settings:manage', 'Manage platform-wide SMTP, SMS and WhatsApp credentials for Email/SMS/WhatsApp sending')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "admin_role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM "admin_roles" r
JOIN "admin_permissions" p ON p."key" = 'notification-settings:manage'
WHERE r."name" IN ('SUPER_ADMIN', 'TECHNICAL_ADMIN')
ON CONFLICT DO NOTHING;
