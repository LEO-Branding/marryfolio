CREATE TABLE "budget_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"wedding_id" uuid NOT NULL,
	"name" text NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "budget_categories_tenant_id_id" UNIQUE("tenant_id","id"),
	CONSTRAINT "budget_categories_tenant_name" UNIQUE("tenant_id","name")
);
--> statement-breakpoint
CREATE TABLE "budget_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	"title" text NOT NULL,
	"vendor" text,
	"estimate_amount" bigint DEFAULT 0 NOT NULL,
	"actual_amount" bigint,
	"paid_amount" bigint DEFAULT 0 NOT NULL,
	"due_date" date,
	"payer_side" text DEFAULT 'both' NOT NULL,
	"notes" text,
	"sort" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "budget_items_tenant_id_id" UNIQUE("tenant_id","id"),
	CONSTRAINT "budget_items_payer_side_check" CHECK ("payer_side" in ('groom', 'bride', 'both')),
	CONSTRAINT "budget_items_amounts_check" CHECK ("budget_items"."estimate_amount" >= 0 and ("budget_items"."actual_amount" is null or "budget_items"."actual_amount" >= 0) and "budget_items"."paid_amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "gift_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"wedding_id" uuid NOT NULL,
	"guest_id" uuid,
	"amount" bigint NOT NULL,
	"currency" text NOT NULL,
	"method" text NOT NULL,
	"received_on" date,
	"side" text DEFAULT 'both' NOT NULL,
	"note" text,
	"source" text NOT NULL,
	"import_batch_id" uuid,
	"status" text DEFAULT 'confirmed' NOT NULL,
	"matched_by" text,
	"payer_name" text,
	"bank_note" text,
	"external_ref" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gift_entries_tenant_id_id" UNIQUE("tenant_id","id"),
	CONSTRAINT "gift_entries_tenant_external_ref" UNIQUE("tenant_id","external_ref"),
	CONSTRAINT "gift_entries_amount_check" CHECK ("gift_entries"."amount" > 0),
	CONSTRAINT "gift_entries_currency_check" CHECK ("gift_entries"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "gift_entries_method_check" CHECK ("method" in ('cash', 'transfer', 'other')),
	CONSTRAINT "gift_entries_side_check" CHECK ("side" in ('groom', 'bride', 'both')),
	CONSTRAINT "gift_entries_source_check" CHECK ("source" in ('manual', 'import')),
	CONSTRAINT "gift_entries_batch_check" CHECK (("gift_entries"."source" = 'import') = ("gift_entries"."import_batch_id" is not null)),
	CONSTRAINT "gift_entries_status_check" CHECK ("status" in ('confirmed', 'needs_review', 'ignored')),
	CONSTRAINT "gift_entries_matched_by_check" CHECK ("matched_by" in ('code', 'manual')),
	CONSTRAINT "gift_entries_matched_guest_check" CHECK ("gift_entries"."matched_by" is null or "gift_entries"."guest_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "gift_import_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"wedding_id" uuid NOT NULL,
	"file_name" text NOT NULL,
	"file_id" uuid,
	"row_count" integer DEFAULT 0 NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gift_import_batches_tenant_id_id" UNIQUE("tenant_id","id"),
	CONSTRAINT "gift_import_batches_row_count_check" CHECK ("gift_import_batches"."row_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "schedule_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"wedding_id" uuid NOT NULL,
	"event_id" uuid,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone,
	"title" text NOT NULL,
	"place" text,
	"owners" text,
	"side" text DEFAULT 'both' NOT NULL,
	"auspicious_note" text,
	"notes" text,
	"sort" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "schedule_items_tenant_id_id" UNIQUE("tenant_id","id"),
	CONSTRAINT "schedule_items_side_check" CHECK ("side" in ('groom', 'bride', 'both')),
	CONSTRAINT "schedule_items_ends_check" CHECK ("schedule_items"."ends_at" is null or "schedule_items"."ends_at" >= "schedule_items"."starts_at")
);
--> statement-breakpoint
ALTER TABLE "guest_events" ADD COLUMN "attended_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "guests" ADD COLUMN "invite_code" text;--> statement-breakpoint
ALTER TABLE "weddings" ADD COLUMN "currency" text DEFAULT 'VND' NOT NULL;--> statement-breakpoint
UPDATE "weddings" SET "currency" = 'JPY' WHERE "market" = 'jp';--> statement-breakpoint
ALTER TABLE "budget_categories" ADD CONSTRAINT "budget_categories_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_categories" ADD CONSTRAINT "budget_categories_wedding_fk" FOREIGN KEY ("tenant_id","wedding_id") REFERENCES "public"."weddings"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_items" ADD CONSTRAINT "budget_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_items" ADD CONSTRAINT "budget_items_category_fk" FOREIGN KEY ("tenant_id","category_id") REFERENCES "public"."budget_categories"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gift_entries" ADD CONSTRAINT "gift_entries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gift_entries" ADD CONSTRAINT "gift_entries_wedding_fk" FOREIGN KEY ("tenant_id","wedding_id") REFERENCES "public"."weddings"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gift_entries" ADD CONSTRAINT "gift_entries_guest_fk" FOREIGN KEY ("tenant_id","guest_id") REFERENCES "public"."guests"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gift_entries" ADD CONSTRAINT "gift_entries_import_batch_fk" FOREIGN KEY ("tenant_id","import_batch_id") REFERENCES "public"."gift_import_batches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gift_import_batches" ADD CONSTRAINT "gift_import_batches_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gift_import_batches" ADD CONSTRAINT "gift_import_batches_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gift_import_batches" ADD CONSTRAINT "gift_import_batches_wedding_fk" FOREIGN KEY ("tenant_id","wedding_id") REFERENCES "public"."weddings"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gift_import_batches" ADD CONSTRAINT "gift_import_batches_file_fk" FOREIGN KEY ("tenant_id","file_id") REFERENCES "public"."files"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_items" ADD CONSTRAINT "schedule_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_items" ADD CONSTRAINT "schedule_items_wedding_fk" FOREIGN KEY ("tenant_id","wedding_id") REFERENCES "public"."weddings"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_items" ADD CONSTRAINT "schedule_items_event_fk" FOREIGN KEY ("tenant_id","event_id") REFERENCES "public"."wedding_events"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "budget_items_tenant_category_idx" ON "budget_items" USING btree ("tenant_id","category_id");--> statement-breakpoint
CREATE INDEX "gift_entries_tenant_guest_idx" ON "gift_entries" USING btree ("tenant_id","guest_id");--> statement-breakpoint
CREATE INDEX "gift_entries_tenant_status_idx" ON "gift_entries" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE INDEX "schedule_items_tenant_starts_idx" ON "schedule_items" USING btree ("tenant_id","starts_at");--> statement-breakpoint
ALTER TABLE "guests" ADD CONSTRAINT "guests_tenant_invite_code" UNIQUE("tenant_id","invite_code");--> statement-breakpoint
ALTER TABLE "guests" ADD CONSTRAINT "guests_invite_code_check" CHECK ("guests"."invite_code" ~ '^[2-9A-HJKMNP-TV-Z]{4,10}$');--> statement-breakpoint
ALTER TABLE "weddings" ADD CONSTRAINT "weddings_currency_check" CHECK ("currency" in ('VND', 'JPY'));