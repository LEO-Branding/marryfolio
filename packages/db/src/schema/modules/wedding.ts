import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { user } from "../auth.js";
import { createdAt, files, oneOf, tenantId, updatedAt } from "../platform.js";

export const WEDDING_MARKETS = ["vn", "jp"] as const;
export const WEDDING_LOCALES = ["vi", "ja"] as const;
export const WEDDING_EVENT_KINDS = [
  "vn_an_hoi",
  "vn_vu_quy",
  "vn_thanh_hon",
  "vn_tiec_cuoi",
  "jp_kyoshiki",
  "jp_hiroen",
  "jp_nijikai",
  "other",
] as const;
export const GUEST_SIDES = ["groom", "bride", "both"] as const;
export const WEDDING_CURRENCIES = ["VND", "JPY"] as const;
export const GIFT_METHODS = ["cash", "transfer", "other"] as const;
export const GIFT_SOURCES = ["manual", "import"] as const;
export const GIFT_STATUSES = ["confirmed", "needs_review", "ignored"] as const;
export const GIFT_MATCHED_BY = ["code", "manual"] as const;
// Human-typeable: no 0/O, 1/I/L, U. Guests type it into a bank transfer note.
export const INVITE_CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ";

// One wedding per tenant; the slug is global because it is the public /i/<slug> path.
export const weddings = pgTable(
  "weddings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    title: text("title").notNull(),
    market: text("market").notNull(),
    defaultLocale: text("default_locale").notNull(),
    slug: text("slug").notNull(),
    templateId: text("template_id"),
    content: jsonb("content").$type<Record<string, unknown>>(),
    publishedTemplateId: text("published_template_id"),
    publishedContent: jsonb("published_content").$type<Record<string, unknown>>(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    unpublishedAt: timestamp("unpublished_at", { withTimezone: true }),
    rsvpDeadline: date("rsvp_deadline", { mode: "string" }),
    noindex: boolean("noindex").notNull().default(true),
    rsvpAskAddress: boolean("rsvp_ask_address").notNull(),
    // Budget amounts are in this currency; VND and JPY have no minor unit, so amounts are whole numbers.
    currency: text("currency").notNull().default("VND"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("weddings_tenant_id_id").on(t.tenantId, t.id),
    unique("weddings_tenant_unique").on(t.tenantId),
    unique("weddings_slug_unique").on(t.slug),
    check("weddings_market_check", oneOf("market", WEDDING_MARKETS)),
    check("weddings_default_locale_check", oneOf("default_locale", WEDDING_LOCALES)),
    check("weddings_slug_check", sql`${t.slug} ~ '^[a-z0-9-]{3,60}$'`),
    check("weddings_currency_check", oneOf("currency", WEDDING_CURRENCIES)),
  ],
);

// Lunar date and rokuyo are derived at render time, never stored.
export const weddingEvents = pgTable(
  "wedding_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    weddingId: uuid("wedding_id").notNull(),
    kind: text("kind").notNull(),
    title: text("title").notNull().default(""),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    doorsAt: timestamp("doors_at", { withTimezone: true }),
    venueName: text("venue_name").notNull().default(""),
    address: text("address").notNull().default(""),
    mapUrl: text("map_url"),
    notes: text("notes"),
    sort: integer("sort").notNull().default(0),
    rsvpEnabled: boolean("rsvp_enabled").notNull().default(true),
    familyOnly: boolean("family_only").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("wedding_events_tenant_id_id").on(t.tenantId, t.id),
    foreignKey({
      name: "wedding_events_wedding_fk",
      columns: [t.tenantId, t.weddingId],
      foreignColumns: [weddings.tenantId, weddings.id],
    }),
    check("wedding_events_kind_check", oneOf("kind", WEDDING_EVENT_KINDS)),
  ],
);

// token is stored as is (not hashed): the workspace shows and copies each guest's link.
export const guests = pgTable(
  "guests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    weddingId: uuid("wedding_id").notNull(),
    displayName: text("display_name").notNull(),
    furigana: text("furigana"),
    honorific: text("honorific").notNull().default(""),
    greetingOverride: text("greeting_override"),
    side: text("side").notNull().default("both"),
    groupLabel: text("group_label"),
    partyCap: integer("party_cap").notNull().default(1),
    locale: text("locale"),
    token: text("token").notNull(),
    // One code per guest row (the invitation unit; a household is one row with party_cap > 1).
    // Nullable so rows from before codes existed migrate; the app assigns codes.
    inviteCode: text("invite_code"),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("guests_tenant_id_id").on(t.tenantId, t.id),
    unique("guests_token_unique").on(t.token),
    unique("guests_tenant_invite_code").on(t.tenantId, t.inviteCode),
    foreignKey({
      name: "guests_wedding_fk",
      columns: [t.tenantId, t.weddingId],
      foreignColumns: [weddings.tenantId, weddings.id],
    }),
    check("guests_side_check", oneOf("side", GUEST_SIDES)),
    check("guests_locale_check", sql`${t.locale} is null or ${t.locale} in ('vi', 'ja')`),
    check("guests_party_cap_check", sql`${t.partyCap} >= 1`),
    check("guests_invite_code_check", sql`${t.inviteCode} ~ '^[2-9A-HJKMNP-TV-Z]{4,10}$'`),
  ],
);

// Cascades: removing an event or a guest removes the invitation link; the composite FK keeps tenant_id.
export const guestEvents = pgTable(
  "guest_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    guestId: uuid("guest_id").notNull(),
    eventId: uuid("event_id").notNull(),
    // Actual attendance on the day, distinct from the RSVP answer.
    attendedAt: timestamp("attended_at", { withTimezone: true }),
  },
  (t) => [
    unique("guest_events_tenant_id_id").on(t.tenantId, t.id),
    unique("guest_events_guest_event").on(t.guestId, t.eventId),
    foreignKey({
      name: "guest_events_guest_fk",
      columns: [t.tenantId, t.guestId],
      foreignColumns: [guests.tenantId, guests.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "guest_events_event_fk",
      columns: [t.tenantId, t.eventId],
      foreignColumns: [weddingEvents.tenantId, weddingEvents.id],
    }).onDelete("cascade"),
  ],
);

export const rsvpResponses = pgTable(
  "rsvp_responses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    guestId: uuid("guest_id").notNull(),
    message: text("message"),
    contact: text("contact"),
    furigana: text("furigana"),
    postalCode: text("postal_code"),
    address: text("address"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    unique("rsvp_responses_tenant_id_id").on(t.tenantId, t.id),
    unique("rsvp_responses_guest_unique").on(t.guestId),
    foreignKey({
      name: "rsvp_responses_guest_fk",
      columns: [t.tenantId, t.guestId],
      foreignColumns: [guests.tenantId, guests.id],
    }).onDelete("cascade"),
  ],
);

export const rsvpEventAnswers = pgTable(
  "rsvp_event_answers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    guestId: uuid("guest_id").notNull(),
    eventId: uuid("event_id").notNull(),
    attending: boolean("attending").notNull(),
    adults: integer("adults").notNull().default(0),
    children: integer("children").notNull().default(0),
    dietary: text("dietary"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    unique("rsvp_event_answers_tenant_id_id").on(t.tenantId, t.id),
    unique("rsvp_event_answers_guest_event").on(t.guestId, t.eventId),
    foreignKey({
      name: "rsvp_event_answers_guest_fk",
      columns: [t.tenantId, t.guestId],
      foreignColumns: [guests.tenantId, guests.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "rsvp_event_answers_event_fk",
      columns: [t.tenantId, t.eventId],
      foreignColumns: [weddingEvents.tenantId, weddingEvents.id],
    }).onDelete("cascade"),
    check("rsvp_event_answers_counts_check", sql`${t.adults} >= 0 and ${t.children} >= 0`),
  ],
);

// Run-of-show. event_id null = a day-level item not tied to one ceremony (make-up, travel). Lunar date and
// rokuyo are derived at render time, never stored.
export const scheduleItems = pgTable(
  "schedule_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    weddingId: uuid("wedding_id").notNull(),
    eventId: uuid("event_id"),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    title: text("title").notNull(),
    place: text("place"),
    owners: text("owners"),
    side: text("side").notNull().default("both"),
    auspiciousNote: text("auspicious_note"),
    notes: text("notes"),
    sort: integer("sort").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("schedule_items_tenant_id_id").on(t.tenantId, t.id),
    foreignKey({
      name: "schedule_items_wedding_fk",
      columns: [t.tenantId, t.weddingId],
      foreignColumns: [weddings.tenantId, weddings.id],
    }),
    // SET NULL would null tenant_id too, so deleting a ceremony deletes its items.
    foreignKey({
      name: "schedule_items_event_fk",
      columns: [t.tenantId, t.eventId],
      foreignColumns: [weddingEvents.tenantId, weddingEvents.id],
    }).onDelete("cascade"),
    check("schedule_items_side_check", oneOf("side", GUEST_SIDES)),
    check("schedule_items_ends_check", sql`${t.endsAt} is null or ${t.endsAt} >= ${t.startsAt}`),
    index("schedule_items_tenant_starts_idx").on(t.tenantId, t.startsAt),
  ],
);

export const budgetCategories = pgTable(
  "budget_categories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    weddingId: uuid("wedding_id").notNull(),
    name: text("name").notNull(),
    sort: integer("sort").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("budget_categories_tenant_id_id").on(t.tenantId, t.id),
    unique("budget_categories_tenant_name").on(t.tenantId, t.name),
    foreignKey({
      name: "budget_categories_wedding_fk",
      columns: [t.tenantId, t.weddingId],
      foreignColumns: [weddings.tenantId, weddings.id],
    }),
  ],
);

// Amounts are in weddings.currency. actual_amount null = not known yet; 0 is a real zero.
export const budgetItems = pgTable(
  "budget_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    categoryId: uuid("category_id").notNull(),
    title: text("title").notNull(),
    vendor: text("vendor"),
    estimateAmount: bigint("estimate_amount", { mode: "number" }).notNull().default(0),
    actualAmount: bigint("actual_amount", { mode: "number" }),
    paidAmount: bigint("paid_amount", { mode: "number" }).notNull().default(0),
    dueDate: date("due_date", { mode: "string" }),
    payerSide: text("payer_side").notNull().default("both"),
    notes: text("notes"),
    sort: integer("sort").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("budget_items_tenant_id_id").on(t.tenantId, t.id),
    // Restrict: a category is emptied (items moved or deleted) before it is deleted.
    foreignKey({
      name: "budget_items_category_fk",
      columns: [t.tenantId, t.categoryId],
      foreignColumns: [budgetCategories.tenantId, budgetCategories.id],
    }).onDelete("restrict"),
    check("budget_items_payer_side_check", oneOf("payer_side", GUEST_SIDES)),
    check(
      "budget_items_amounts_check",
      sql`${t.estimateAmount} >= 0 and (${t.actualAmount} is null or ${t.actualAmount} >= 0) and ${t.paidAmount} >= 0`,
    ),
    index("budget_items_tenant_category_idx").on(t.tenantId, t.categoryId),
  ],
);

export const giftImportBatches = pgTable(
  "gift_import_batches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    weddingId: uuid("wedding_id").notNull(),
    fileName: text("file_name").notNull(),
    fileId: uuid("file_id"),
    rowCount: integer("row_count").notNull().default(0),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    unique("gift_import_batches_tenant_id_id").on(t.tenantId, t.id),
    foreignKey({
      name: "gift_import_batches_wedding_fk",
      columns: [t.tenantId, t.weddingId],
      foreignColumns: [weddings.tenantId, weddings.id],
    }),
    foreignKey({
      name: "gift_import_batches_file_fk",
      columns: [t.tenantId, t.fileId],
      foreignColumns: [files.tenantId, files.id],
    }),
    check("gift_import_batches_row_count_check", sql`${t.rowCount} >= 0`),
  ],
);

// Money gifts the couple received, entered by hand or imported from a bank statement. Imported rows the
// code match could not settle wait in the review queue (status needs_review).
export const giftEntries = pgTable(
  "gift_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    weddingId: uuid("wedding_id").notNull(),
    guestId: uuid("guest_id"),
    amount: bigint("amount", { mode: "number" }).notNull(),
    // Per entry, not the wedding's: an envelope can hold another currency.
    currency: text("currency").notNull(),
    method: text("method").notNull(),
    receivedOn: date("received_on", { mode: "string" }),
    side: text("side").notNull().default("both"),
    note: text("note"),
    source: text("source").notNull(),
    importBatchId: uuid("import_batch_id"),
    status: text("status").notNull().default("confirmed"),
    matchedBy: text("matched_by"),
    payerName: text("payer_name"),
    bankNote: text("bank_note"),
    // Dedupe key for re-imported statements; the importer defines it (bank txn id or a row hash).
    externalRef: text("external_ref"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("gift_entries_tenant_id_id").on(t.tenantId, t.id),
    unique("gift_entries_tenant_external_ref").on(t.tenantId, t.externalRef),
    foreignKey({
      name: "gift_entries_wedding_fk",
      columns: [t.tenantId, t.weddingId],
      foreignColumns: [weddings.tenantId, weddings.id],
    }),
    // Restrict: guests are revoked, never deleted, and a gift must not lose its giver silently.
    foreignKey({
      name: "gift_entries_guest_fk",
      columns: [t.tenantId, t.guestId],
      foreignColumns: [guests.tenantId, guests.id],
    }).onDelete("restrict"),
    // Restrict: entries confirmed or edited after an import are money records; undoing an import deletes its
    // entries explicitly first, never as a side effect of deleting the batch.
    foreignKey({
      name: "gift_entries_import_batch_fk",
      columns: [t.tenantId, t.importBatchId],
      foreignColumns: [giftImportBatches.tenantId, giftImportBatches.id],
    }).onDelete("restrict"),
    check("gift_entries_amount_check", sql`${t.amount} > 0`),
    check("gift_entries_currency_check", sql`${t.currency} ~ '^[A-Z]{3}$'`),
    check("gift_entries_method_check", oneOf("method", GIFT_METHODS)),
    check("gift_entries_side_check", oneOf("side", GUEST_SIDES)),
    check("gift_entries_source_check", oneOf("source", GIFT_SOURCES)),
    check("gift_entries_batch_check", sql`(${t.source} = 'import') = (${t.importBatchId} is not null)`),
    check("gift_entries_status_check", oneOf("status", GIFT_STATUSES)),
    // A NULL matched_by passes: CHECK only rejects false.
    check("gift_entries_matched_by_check", oneOf("matched_by", GIFT_MATCHED_BY)),
    check("gift_entries_matched_guest_check", sql`${t.matchedBy} is null or ${t.guestId} is not null`),
    index("gift_entries_tenant_guest_idx").on(t.tenantId, t.guestId),
    index("gift_entries_tenant_status_idx").on(t.tenantId, t.status),
  ],
);
