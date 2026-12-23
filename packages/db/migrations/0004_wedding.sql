CREATE TABLE "guest_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"guest_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	CONSTRAINT "guest_events_tenant_id_id" UNIQUE("tenant_id","id"),
	CONSTRAINT "guest_events_guest_event" UNIQUE("guest_id","event_id")
);
--> statement-breakpoint
CREATE TABLE "guests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"wedding_id" uuid NOT NULL,
	"display_name" text NOT NULL,
	"furigana" text,
	"honorific" text DEFAULT '' NOT NULL,
	"greeting_override" text,
	"side" text DEFAULT 'both' NOT NULL,
	"group_label" text,
	"party_cap" integer DEFAULT 1 NOT NULL,
	"locale" text,
	"token" text NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "guests_tenant_id_id" UNIQUE("tenant_id","id"),
	CONSTRAINT "guests_token_unique" UNIQUE("token"),
	CONSTRAINT "guests_side_check" CHECK ("side" in ('groom', 'bride', 'both')),
	CONSTRAINT "guests_locale_check" CHECK ("guests"."locale" is null or "guests"."locale" in ('vi', 'ja')),
	CONSTRAINT "guests_party_cap_check" CHECK ("guests"."party_cap" >= 1)
);
--> statement-breakpoint
CREATE TABLE "rsvp_event_answers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"guest_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"attending" boolean NOT NULL,
	"adults" integer DEFAULT 0 NOT NULL,
	"children" integer DEFAULT 0 NOT NULL,
	"dietary" text,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "rsvp_event_answers_tenant_id_id" UNIQUE("tenant_id","id"),
	CONSTRAINT "rsvp_event_answers_guest_event" UNIQUE("guest_id","event_id"),
	CONSTRAINT "rsvp_event_answers_counts_check" CHECK ("rsvp_event_answers"."adults" >= 0 and "rsvp_event_answers"."children" >= 0)
);
--> statement-breakpoint
CREATE TABLE "rsvp_responses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"guest_id" uuid NOT NULL,
	"message" text,
	"contact" text,
	"furigana" text,
	"postal_code" text,
	"address" text,
	"submitted_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "rsvp_responses_tenant_id_id" UNIQUE("tenant_id","id"),
	CONSTRAINT "rsvp_responses_guest_unique" UNIQUE("guest_id")
);
--> statement-breakpoint
CREATE TABLE "wedding_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"wedding_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"doors_at" timestamp with time zone,
	"venue_name" text DEFAULT '' NOT NULL,
	"address" text DEFAULT '' NOT NULL,
	"map_url" text,
	"notes" text,
	"sort" integer DEFAULT 0 NOT NULL,
	"rsvp_enabled" boolean DEFAULT true NOT NULL,
	"family_only" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wedding_events_tenant_id_id" UNIQUE("tenant_id","id"),
	CONSTRAINT "wedding_events_kind_check" CHECK ("kind" in ('vn_an_hoi', 'vn_vu_quy', 'vn_thanh_hon', 'vn_tiec_cuoi', 'jp_kyoshiki', 'jp_hiroen', 'jp_nijikai', 'other'))
);
--> statement-breakpoint
CREATE TABLE "weddings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"title" text NOT NULL,
	"market" text NOT NULL,
	"default_locale" text NOT NULL,
	"slug" text NOT NULL,
	"template_id" text,
	"content" jsonb,
	"published_template_id" text,
	"published_content" jsonb,
	"published_at" timestamp with time zone,
	"unpublished_at" timestamp with time zone,
	"rsvp_deadline" date,
	"noindex" boolean DEFAULT true NOT NULL,
	"rsvp_ask_address" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "weddings_tenant_id_id" UNIQUE("tenant_id","id"),
	CONSTRAINT "weddings_tenant_unique" UNIQUE("tenant_id"),
	CONSTRAINT "weddings_slug_unique" UNIQUE("slug"),
	CONSTRAINT "weddings_market_check" CHECK ("market" in ('vn', 'jp')),
	CONSTRAINT "weddings_default_locale_check" CHECK ("default_locale" in ('vi', 'ja')),
	CONSTRAINT "weddings_slug_check" CHECK ("weddings"."slug" ~ '^[a-z0-9-]{3,60}$')
);
--> statement-breakpoint
ALTER TABLE "guest_events" ADD CONSTRAINT "guest_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guest_events" ADD CONSTRAINT "guest_events_guest_fk" FOREIGN KEY ("tenant_id","guest_id") REFERENCES "public"."guests"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guest_events" ADD CONSTRAINT "guest_events_event_fk" FOREIGN KEY ("tenant_id","event_id") REFERENCES "public"."wedding_events"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guests" ADD CONSTRAINT "guests_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guests" ADD CONSTRAINT "guests_wedding_fk" FOREIGN KEY ("tenant_id","wedding_id") REFERENCES "public"."weddings"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rsvp_event_answers" ADD CONSTRAINT "rsvp_event_answers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rsvp_event_answers" ADD CONSTRAINT "rsvp_event_answers_guest_fk" FOREIGN KEY ("tenant_id","guest_id") REFERENCES "public"."guests"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rsvp_event_answers" ADD CONSTRAINT "rsvp_event_answers_event_fk" FOREIGN KEY ("tenant_id","event_id") REFERENCES "public"."wedding_events"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rsvp_responses" ADD CONSTRAINT "rsvp_responses_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rsvp_responses" ADD CONSTRAINT "rsvp_responses_guest_fk" FOREIGN KEY ("tenant_id","guest_id") REFERENCES "public"."guests"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wedding_events" ADD CONSTRAINT "wedding_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wedding_events" ADD CONSTRAINT "wedding_events_wedding_fk" FOREIGN KEY ("tenant_id","wedding_id") REFERENCES "public"."weddings"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "weddings" ADD CONSTRAINT "weddings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;