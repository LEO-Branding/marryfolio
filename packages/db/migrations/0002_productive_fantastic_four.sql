ALTER TABLE "mail_templates" DROP CONSTRAINT "mail_templates_tenant_key";--> statement-breakpoint
ALTER TABLE "mail_templates" ADD COLUMN "locale" text DEFAULT 'vi' NOT NULL;--> statement-breakpoint
ALTER TABLE "mail_templates" ADD CONSTRAINT "mail_templates_tenant_key_locale" UNIQUE("tenant_id","key","locale");