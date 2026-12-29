import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { user } from "./auth.js";

// Tables without a tenant_id. The schema-walk test requires every other exported table to carry
// tenant_id uuid not null and unique (tenant_id, id). email_outbox is listed because platform mail
// (e.g. an invite to a not-yet-existing tenant) has no tenant: its tenant_id is nullable.
export const NON_TENANT_TABLES: readonly string[] = [
  "user",
  "session",
  "account",
  "verification",
  "tenants",
  "job_runs",
  "email_outbox",
  "app_settings",
  "releases",
  "audit_events",
  "signup_requests",
  "rate_limit",
];

// Enum-like columns are text + CHECK (not pgEnum): adding a value later is a plain constraint swap.
export const oneOf = (column: string, values: readonly string[]) =>
  sql.raw(`"${column}" in (${values.map((v) => `'${v}'`).join(", ")})`);

export const createdAt = () => timestamp("created_at", { withTimezone: true }).defaultNow().notNull();
export const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull();

export const tenants = pgTable("tenants", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  timezone: text("timezone").notNull().default("Asia/Ho_Chi_Minh"),
  settings: jsonb("settings").$type<Record<string, unknown>>().notNull().default({}),
  suspendedAt: timestamp("suspended_at", { withTimezone: true }),
  suspendedReason: text("suspended_reason"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const tenantId = () =>
  uuid("tenant_id")
    .notNull()
    .references(() => tenants.id, { onDelete: "restrict" });

// role is free text: verticals own the role list and the app fails closed on unknown roles.
export const memberships = pgTable(
  "memberships",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    disabledAt: timestamp("disabled_at", { withTimezone: true }),
    disabledBy: text("disabled_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    unique("memberships_tenant_id_id").on(t.tenantId, t.id),
    unique("memberships_tenant_user").on(t.tenantId, t.userId),
    index("memberships_user_idx").on(t.userId),
  ],
);

export const invites = pgTable(
  "invites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    email: text("email").notNull(),
    role: text("role").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    // Null for the bootstrap invite (no user exists yet) and after its creator is deleted.
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [unique("invites_tenant_id_id").on(t.tenantId, t.id)],
);

// Pre-account: a visitor asking to sign up has no user or tenant yet. ip_hash is an HMAC, never the address.
export const signupRequests = pgTable(
  "signup_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    ipHash: text("ip_hash").notNull(),
    locale: text("locale").notNull(),
    termsVersion: text("terms_version").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("signup_requests_email_created_idx").on(t.email, t.createdAt),
    index("signup_requests_ip_created_idx").on(t.ipHash, t.createdAt),
    index("signup_requests_created_idx").on(t.createdAt),
  ],
);

// System table: jobs run across all tenants, so no tenant_id.
export const jobRuns = pgTable(
  "job_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    job: text("job").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).defaultNow().notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    status: text("status").notNull().default("running"),
    summary: jsonb("summary"),
    error: text("error"),
  },
  (t) => [
    index("job_runs_job_status_finished_idx").on(t.job, t.status, t.finishedAt.desc()),
    check("job_runs_status_check", oneOf("status", ["running", "ok", "failed"])),
  ],
);

/** One list for the CHECK below and for the mail module's EmailStatus type. */
export const EMAIL_STATUSES = [
  "queued",
  "sending",
  "sent",
  "delivered",
  "failed",
  "bounced",
  "complained",
] as const;

export const emailOutbox = pgTable(
  "email_outbox",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "restrict" }),
    kind: text("kind").notNull(),
    dedupeKey: text("dedupe_key").notNull(),
    toAddress: text("to_address").notNull(),
    cc: text("cc").array().notNull().default(sql`'{}'::text[]`),
    fromHeader: text("from_header").notNull(),
    replyTo: text("reply_to").notNull(),
    subject: text("subject").notNull(),
    bodyText: text("body_text").notNull(),
    bodyHtml: text("body_html"),
    status: text("status").notNull().default("queued"),
    attempts: integer("attempts").notNull().default(0),
    firstAttemptAt: timestamp("first_attempt_at", { withTimezone: true }),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    providerMessageId: text("provider_message_id"),
    lastError: text("last_error"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    deliveryCheckedAt: timestamp("delivery_checked_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // NULLS NOT DISTINCT: platform mail has a null tenant_id, which Postgres would otherwise treat as
    // always-distinct, so those rows would never dedupe.
    unique("email_outbox_tenant_dedupe").on(t.tenantId, t.dedupeKey).nullsNotDistinct(),
    check("email_outbox_status_check", oneOf("status", EMAIL_STATUSES)),
    // The poller asks the provider by this id; a reached-the-provider row without one would fail the
    // whole poll every run.
    check(
      "email_outbox_provider_id_check",
      sql`${t.status} not in ('sent', 'delivered', 'bounced', 'complained') or ${t.providerMessageId} is not null`,
    ),
    index("email_outbox_queue_idx").on(t.tenantId, t.status, t.nextAttemptAt),
  ],
);

export const mailTemplates = pgTable(
  "mail_templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    key: text("key").notNull(),
    locale: text("locale").notNull().default("vi"),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    updatedBy: text("updated_by").references(() => user.id, { onDelete: "set null" }),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("mail_templates_tenant_id_id").on(t.tenantId, t.id),
    unique("mail_templates_tenant_key_locale").on(t.tenantId, t.key, t.locale),
  ],
);

// tenant_id is nullable: platform-level actions (ban, tenant create) belong to no tenant.
export const auditEvents = pgTable(
  "audit_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "restrict" }),
    actorUserId: text("actor_user_id").references(() => user.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    summary: jsonb("summary").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [index("audit_events_tenant_created_idx").on(t.tenantId, sql`${t.createdAt} desc`)],
);

// Files are only soft-deleted: a composite FK from a tenant table cannot use SET NULL, which would
// null tenant_id. consumed_at marks an import file as committed.
export const files = pgTable(
  "files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    ownerUserId: text("owner_user_id").references(() => user.id, { onDelete: "set null" }),
    purpose: text("purpose").notNull(),
    originalName: text("original_name").notNull(),
    mime: text("mime").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    sha256: text("sha256").notNull(),
    storageKey: text("storage_key").notNull().unique(),
    createdAt: createdAt(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
  },
  (t) => [unique("files_tenant_id_id").on(t.tenantId, t.id)],
);
