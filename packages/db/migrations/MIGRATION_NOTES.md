# Migration notes

Every migration gets a section here with its rollback path.

This product's migration history is its own and starts at its `0000`. Upgrade a database only from an earlier
release of this product (`docs/INSTALL.md` section 10).

## 0000 baseline

Creates the platform, auth and notes tables:

- better-auth: `user`, `session` (with `active_tenant_id`), `account`, `verification`
- platform: `tenants`, `memberships`, `invites`, `job_runs`, `email_outbox`
- app: `app_settings`, `releases`
- vertical sample: `notes`

Rollback: drop the database (no prior state).

## 0001 audit, mail templates, files, admin plugin columns

Adds:

- better-auth admin plugin columns: `user.banned`, `user.ban_reason`, `user.ban_expires`, `session.impersonated_by`
- platform: `mail_templates`, `audit_events` (nullable tenant_id), `files` (including `consumed_at`)
- `notes.attachment_file_id` with composite FK `(tenant_id, attachment_file_id) -> files(tenant_id, id)`

Rollback (run in this order; data in the dropped tables and columns is lost):

```sql
ALTER TABLE "notes" DROP CONSTRAINT "notes_attachment_file_fk";
ALTER TABLE "notes" DROP COLUMN "attachment_file_id";
DROP TABLE "files";
DROP TABLE "audit_events";
DROP TABLE "mail_templates";
ALTER TABLE "user" DROP COLUMN "banned";
ALTER TABLE "user" DROP COLUMN "ban_reason";
ALTER TABLE "user" DROP COLUMN "ban_expires";
ALTER TABLE "session" DROP COLUMN "impersonated_by";
DELETE FROM drizzle.__drizzle_migrations WHERE created_at = (SELECT max(created_at) FROM drizzle.__drizzle_migrations);
```

## 0002 per-locale mail templates

Adds `mail_templates.locale` (`text not null default 'vi'`; existing rows become `vi`) and replaces the unique
`(tenant_id, key)` with `(tenant_id, key, locale)`.

Rollback (non-`vi` overrides are lost):

```sql
DELETE FROM mail_templates WHERE locale <> 'vi';
ALTER TABLE "mail_templates" DROP CONSTRAINT "mail_templates_tenant_key_locale";
ALTER TABLE "mail_templates" DROP COLUMN "locale";
ALTER TABLE "mail_templates" ADD CONSTRAINT "mail_templates_tenant_key" UNIQUE("tenant_id","key");
DELETE FROM drizzle.__drizzle_migrations WHERE created_at = (SELECT max(created_at) FROM drizzle.__drizzle_migrations);
```

## 0003 drop the `notes` example table

The template's example module (`module-notes`) is replaced by `module-wedding`. Drops `notes` (destructive: its
rows are deleted).

Rollback (roll back `0004` first if it is applied). This recreates the empty table as `0000` + `0001` defined it;
the dropped rows are not recoverable except from a backup, and no application code reads `notes` any more:

```sql
CREATE TABLE "notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"title" text NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"author_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"attachment_file_id" uuid,
	CONSTRAINT "notes_tenant_id_id" UNIQUE("tenant_id","id")
);
ALTER TABLE "notes" ADD CONSTRAINT "notes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "notes" ADD CONSTRAINT "notes_author_user_id_user_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "notes" ADD CONSTRAINT "notes_attachment_file_fk" FOREIGN KEY ("tenant_id","attachment_file_id") REFERENCES "public"."files"("tenant_id","id") ON DELETE no action ON UPDATE no action;
CREATE INDEX "notes_tenant_created_idx" ON "notes" USING btree ("tenant_id","created_at" desc);
DELETE FROM drizzle.__drizzle_migrations WHERE created_at = (SELECT max(created_at) FROM drizzle.__drizzle_migrations);
```

## 0004 wedding module tables

Creates `weddings` (one per tenant, global `slug`, draft `content`/`template_id` and their `published_*` copies,
`rsvp_deadline`, `noindex`, `rsvp_ask_address`), `wedding_events`, `guests` (unique `token`), `guest_events`,
`rsvp_responses` (one per guest, with `furigana`, `postal_code`, `address`) and `rsvp_event_answers` (unique
`(guest_id, event_id)`). Enums are `text` + CHECK; every FK between them is composite with `tenant_id`.

Rollback (all wedding data is lost):

```sql
DROP TABLE "rsvp_event_answers";
DROP TABLE "rsvp_responses";
DROP TABLE "guest_events";
DROP TABLE "guests";
DROP TABLE "wedding_events";
DROP TABLE "weddings";
DELETE FROM drizzle.__drizzle_migrations WHERE created_at = (SELECT max(created_at) FROM drizzle.__drizzle_migrations);
```

## 0005 phase-2 foundation

Adds every phase-2 table in one migration so feature work never adds its own: `schedule_items` (run-of-show,
optional `event_id` that cascades with the event), `budget_categories` + `budget_items` (whole-unit `bigint`
amounts, category delete restricted while it has items), `gift_import_batches` + `gift_entries` (manual or imported
money gifts; import entries require a batch, and a batch or guest with entries cannot be deleted; `matched_by`
requires a guest; `unique(tenant_id, external_ref)` dedupes re-imports). Adds `weddings.currency` (`VND`|`JPY`, existing `jp` weddings set to `JPY`),
`guests.invite_code` (nullable, unique per tenant, unambiguous alphabet CHECK) and `guest_events.attended_at`.
Purely additive: no existing column or row is dropped.

Rollback (phase-2 data is lost):

```sql
DROP TABLE "gift_entries";
DROP TABLE "gift_import_batches";
DROP TABLE "budget_items";
DROP TABLE "budget_categories";
DROP TABLE "schedule_items";
ALTER TABLE "guests" DROP CONSTRAINT "guests_invite_code_check";
ALTER TABLE "guests" DROP CONSTRAINT "guests_tenant_invite_code";
ALTER TABLE "guests" DROP COLUMN "invite_code";
ALTER TABLE "guest_events" DROP COLUMN "attended_at";
ALTER TABLE "weddings" DROP CONSTRAINT "weddings_currency_check";
ALTER TABLE "weddings" DROP COLUMN "currency";
DELETE FROM drizzle.__drizzle_migrations WHERE created_at = (SELECT max(created_at) FROM drizzle.__drizzle_migrations);
```

## 0006 public sign-up and suspension

Adds `signup_requests` (non-tenant: a mailed sign-up token, stored hashed, with an HMAC of the visitor's IP),
`rate_limit` (non-tenant: better-auth's limiter counters, holds raw client IPs) and the nullable
`tenants.suspended_at` and `tenants.suspended_reason`. Purely additive.

Rollback (pending sign-up links and suspensions are lost): deploy the previous version first, then

```sql
DROP TABLE "signup_requests";
DROP TABLE "rate_limit";
ALTER TABLE "tenants" DROP COLUMN "suspended_at";
ALTER TABLE "tenants" DROP COLUMN "suspended_reason";
DELETE FROM drizzle.__drizzle_migrations WHERE created_at = (SELECT max(created_at) FROM drizzle.__drizzle_migrations);
```
