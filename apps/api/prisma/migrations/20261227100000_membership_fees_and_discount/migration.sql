-- One-off fees (plan joining fee + first-time registration fee) and a one-off staff discount, snapshotted per membership,
-- so the member's dues match what the Add Member wizard shows. Existing rows get 0 = unchanged dues.
ALTER TABLE "memberships" ADD COLUMN "fees_at_assignment" DECIMAL(10,2) NOT NULL DEFAULT 0;
ALTER TABLE "memberships" ADD COLUMN "discount_at_assignment" DECIMAL(10,2) NOT NULL DEFAULT 0;
