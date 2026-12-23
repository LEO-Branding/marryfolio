import { and, count, eq, schema } from "@app/db";
import {
  ConflictError,
  NotFoundError,
  ValidationError,
  actorOf,
  assertCan,
  audit,
  isUniqueViolation,
  requireFeature,
  type DbOrTx,
  type TenantContext,
} from "@app/core";
import { validateContent, type ValidationIssue } from "@app/invitation-schema";
import { getTemplate } from "@app/invitation-templates";
import { isIsoDate } from "@app/shared/dates";
import { isLocale, type Locale } from "@app/shared/locale";
import { seedDraft, stripInjected } from "./draft.js";
import { WEDDING_PREMIUM_TEMPLATES } from "./features.js";
import { text, throwIfAny, type Issue } from "./input.js";

export type Wedding = typeof schema.weddings.$inferSelect;
export const MARKETS = schema.WEDDING_MARKETS;
export type Market = (typeof MARKETS)[number];

const w = schema.weddings;
export const SLUG_RE = /^[a-z0-9-]{3,60}$/;
const MAX_TITLE = 200;
const MAX_TEMPLATE_ID = 100;
// Draft content is couple-edited JSON; the cap keeps one tenant from storing arbitrarily large rows.
const MAX_CONTENT_BYTES = 256 * 1024;
const DEFAULT_LOCALE: Record<Market, Locale> = { vn: "vi", jp: "ja" };

const isMarket = (v: unknown): v is Market => typeof v === "string" && (MARKETS as readonly string[]).includes(v);

/** Live on the public routes: published and not unpublished since. */
export const isLive = (wedding: Pick<Wedding, "publishedAt" | "unpublishedAt">): boolean =>
  wedding.publishedAt !== null && wedding.unpublishedAt === null;

/** The tenant's wedding or NotFoundError; no permission check (callers assert their own action). */
export async function requireWedding(db: DbOrTx, tenantId: string): Promise<Wedding> {
  const [row] = await db.select().from(w).where(eq(w.tenantId, tenantId));
  if (!row) throw new NotFoundError("wedding");
  return row;
}

export async function getWedding(ctx: TenantContext): Promise<Wedding | null> {
  assertCan(ctx, "wedding.read");
  const [row] = await ctx.db.select().from(w).where(eq(w.tenantId, ctx.tenantId));
  return row ?? null;
}

export async function createWedding(
  ctx: TenantContext,
  input: { market: Market; slug: string; title: string },
): Promise<Wedding> {
  assertCan(ctx, "wedding.write");
  const issues: Issue[] = [];
  if (!isMarket(input.market)) issues.push({ path: "market", message: "invalid" });
  if (typeof input.slug !== "string" || !SLUG_RE.test(input.slug)) issues.push({ path: "slug", message: "invalid" });
  const title = text(issues, "title", input.title, MAX_TITLE, { required: true });
  throwIfAny(issues);
  const market = input.market;

  const slugTaken = () => new ValidationError([{ path: "slug", message: "taken" }]);
  const ensureNoWedding = async () => {
    const [existing] = await ctx.db.select({ id: w.id }).from(w).where(eq(w.tenantId, ctx.tenantId));
    if (existing) throw new ConflictError("wedding_exists");
  };
  await ensureNoWedding();
  const [taken] = await ctx.db.select({ id: w.id }).from(w).where(eq(w.slug, input.slug));
  if (taken) throw slugTaken();
  try {
    return await ctx.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(w)
        .values({
          tenantId: ctx.tenantId,
          market,
          slug: input.slug,
          title: title!,
          defaultLocale: DEFAULT_LOCALE[market],
          rsvpAskAddress: market === "jp",
          currency: market === "jp" ? "JPY" : "VND",
        })
        .returning();
      await audit(tx, actorOf(ctx), { action: "wedding.create", targetType: "wedding", targetId: row!.id });
      return row!;
    });
  } catch (e) {
    // A concurrent create won either unique (tenant or slug); tell the two apart after the rollback.
    if (!isUniqueViolation(e)) throw e;
    await ensureNoWedding();
    throw slugTaken();
  }
}

export type WeddingSettingsInput = {
  title?: string;
  defaultLocale?: Locale;
  rsvpDeadline?: string | null;
  noindex?: boolean;
  rsvpAskAddress?: boolean;
};

/** Patch: an omitted key keeps its value; `rsvpDeadline: null` clears the deadline. */
export async function updateWeddingSettings(ctx: TenantContext, input: WeddingSettingsInput): Promise<Wedding> {
  assertCan(ctx, "wedding.write");
  const issues: Issue[] = [];
  const set: Partial<typeof w.$inferInsert> = {};
  if (input.title !== undefined) {
    const title = text(issues, "title", input.title, MAX_TITLE, { required: true });
    if (title !== null) set.title = title;
  }
  if (input.defaultLocale !== undefined) {
    if (isLocale(input.defaultLocale)) set.defaultLocale = input.defaultLocale;
    else issues.push({ path: "defaultLocale", message: "invalid" });
  }
  if (input.rsvpDeadline !== undefined) {
    if (input.rsvpDeadline === null) set.rsvpDeadline = null;
    else if (typeof input.rsvpDeadline === "string" && isIsoDate(input.rsvpDeadline)) set.rsvpDeadline = input.rsvpDeadline;
    else issues.push({ path: "rsvpDeadline", message: "invalid" });
  }
  for (const key of ["noindex", "rsvpAskAddress"] as const) {
    const v = input[key];
    if (v === undefined) continue;
    if (typeof v === "boolean") set[key] = v;
    else issues.push({ path: key, message: "invalid" });
  }
  throwIfAny(issues);
  if (Object.keys(set).length === 0) return requireWedding(ctx.db, ctx.tenantId);
  return updateWedding(ctx, set, "wedding.settings");
}

// Short codes the web layer translates; anything else a schema can reject is "invalid".
const ISSUE_CODES: Record<string, string> = {
  required: "required",
  maxLength: "too_long",
  maxItems: "too_long",
  additionalProperties: "unknown",
  unevaluatedProperties: "unknown",
};

/** One issue per path (ajv reports a failed `oneOf` once per branch), message = short code. */
function contentIssues(issues: ValidationIssue[]): Issue[] {
  const byPath = new Map<string, Issue>();
  for (const issue of issues) {
    if (byPath.has(issue.path)) continue;
    const message = issue.keyword === undefined ? "family_mismatch" : (ISSUE_CODES[issue.keyword] ?? "invalid");
    byPath.set(issue.path, { path: issue.path, message });
  }
  return [...byPath.values()];
}

/**
 * Validates the draft against the wedding's chosen template and stores it; app-injected keys are dropped first.
 * The published copy changes on `publish`.
 */
export async function saveContent(ctx: TenantContext, content: unknown): Promise<Wedding> {
  assertCan(ctx, "wedding.write");
  if (typeof content !== "object" || content === null || Array.isArray(content)) {
    throw new ValidationError([{ path: "content", message: "invalid" }]);
  }
  const draft = stripInjected(content);
  if (Buffer.byteLength(JSON.stringify(draft)) > MAX_CONTENT_BYTES) {
    throw new ValidationError([{ path: "content", message: "too_large" }]);
  }
  return ctx.db.transaction(async (tx) => {
    // Locked so a concurrent template switch cannot slip between the check and the write.
    const row = await lockWedding(tx, ctx.tenantId);
    if (row.templateId === null) throw new ValidationError([{ path: "templateId", message: "required" }]);
    const tpl = getTemplate(row.templateId);
    if (!tpl) throw new ValidationError([{ path: "templateId", message: "invalid" }]);
    const result = validateContent(row.market as Market, tpl.schema, draft);
    if (!result.ok) throw new ValidationError(contentIssues(result.issues));
    return writeWedding(tx, ctx, row.id, { content: draft }, "wedding.content");
  });
}

/**
 * Chooses the draft template; it must belong to the wedding's market. The draft is re-seeded for it
 * (see `seedDraft`) so it stays valid for the new template.
 */
export async function setTemplate(ctx: TenantContext, templateId: string): Promise<Wedding> {
  assertCan(ctx, "wedding.write");
  const id = typeof templateId === "string" ? templateId.trim() : "";
  const tpl = id === "" || id.length > MAX_TEMPLATE_ID ? null : getTemplate(id);
  if (!tpl) throw new ValidationError([{ path: "templateId", message: "invalid" }]);
  if (tpl.tier === "premium") await requireFeature(ctx, WEDDING_PREMIUM_TEMPLATES);
  return ctx.db.transaction(async (tx) => {
    const row = await lockWedding(tx, ctx.tenantId);
    if (tpl.family !== row.market) throw new ValidationError([{ path: "templateId", message: "family_mismatch" }]);
    const previous = row.templateId === null ? null : getTemplate(row.templateId);
    const content = seedDraft(row.content, tpl, row.defaultLocale, previous ?? undefined);
    return writeWedding(tx, ctx, row.id, { templateId: tpl.id, content }, "wedding.template");
  });
}

export async function publish(ctx: TenantContext): Promise<Wedding> {
  assertCan(ctx, "wedding.publish");
  return ctx.db.transaction(async (tx) => {
    const [row] = await tx.select().from(w).where(eq(w.tenantId, ctx.tenantId)).for("update");
    if (!row) throw new NotFoundError("wedding");
    // Checked on every publish, so a workspace that lost the feature keeps its live copy but cannot replace it.
    if (row.templateId !== null && getTemplate(row.templateId)?.tier === "premium") {
      await requireFeature({ ...ctx, db: tx }, WEDDING_PREMIUM_TEMPLATES);
    }
    const [events] = await tx
      .select({ n: count() })
      .from(schema.weddingEvents)
      .where(and(eq(schema.weddingEvents.tenantId, ctx.tenantId), eq(schema.weddingEvents.weddingId, row.id)));
    const issues: Issue[] = [];
    if (row.templateId === null) issues.push({ path: "publish", message: "no_template" });
    if (row.content === null) issues.push({ path: "publish", message: "no_content" });
    if ((events?.n ?? 0) === 0) issues.push({ path: "publish", message: "no_events" });
    throwIfAny(issues);
    const [out] = await tx
      .update(w)
      .set({
        publishedTemplateId: row.templateId,
        publishedContent: row.content,
        publishedAt: new Date(),
        unpublishedAt: null,
      })
      .where(eq(w.id, row.id))
      .returning();
    await audit(tx, actorOf(ctx), { action: "wedding.publish", targetType: "wedding", targetId: row.id });
    return out!;
  });
}

/** Takes the public pages down; a wedding that is not live is returned unchanged. */
export async function unpublish(ctx: TenantContext): Promise<Wedding> {
  assertCan(ctx, "wedding.publish");
  return ctx.db.transaction(async (tx) => {
    const [row] = await tx.select().from(w).where(eq(w.tenantId, ctx.tenantId)).for("update");
    if (!row) throw new NotFoundError("wedding");
    if (!isLive(row)) return row;
    const [out] = await tx.update(w).set({ unpublishedAt: new Date() }).where(eq(w.id, row.id)).returning();
    await audit(tx, actorOf(ctx), { action: "wedding.unpublish", targetType: "wedding", targetId: row.id });
    return out!;
  });
}

async function lockWedding(tx: DbOrTx, tenantId: string): Promise<Wedding> {
  const [row] = await tx.select().from(w).where(eq(w.tenantId, tenantId)).for("update");
  if (!row) throw new NotFoundError("wedding");
  return row;
}

async function writeWedding(
  tx: DbOrTx,
  ctx: TenantContext,
  weddingId: string,
  set: Partial<typeof w.$inferInsert>,
  action: string,
): Promise<Wedding> {
  const [row] = await tx
    .update(w)
    .set(set)
    .where(and(eq(w.tenantId, ctx.tenantId), eq(w.id, weddingId)))
    .returning();
  if (!row) throw new NotFoundError("wedding");
  // Key names only: titles and content are couple data and stay out of the audit log.
  await audit(tx, actorOf(ctx), {
    action,
    targetType: "wedding",
    targetId: row.id,
    summary: { fields: Object.keys(set) },
  });
  return row;
}

async function updateWedding(
  ctx: TenantContext,
  set: Partial<typeof w.$inferInsert>,
  action: string,
): Promise<Wedding> {
  return ctx.db.transaction(async (tx) => {
    const row = await requireWedding(tx, ctx.tenantId);
    return writeWedding(tx, ctx, row.id, set, action);
  });
}
