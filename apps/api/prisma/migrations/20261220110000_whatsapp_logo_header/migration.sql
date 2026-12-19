-- Gym-specific WhatsApp templates carry the gym's logo as an image header.
ALTER TABLE "tenant_whatsapp_templates" ADD COLUMN "logo_header" BOOLEAN NOT NULL DEFAULT true;
