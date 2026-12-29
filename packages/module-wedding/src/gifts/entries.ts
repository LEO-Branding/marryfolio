import { and, desc, eq, schema, sql } from "@app/db";
import {
  InvalidStateError,
  NotFoundError,
  actorOf,
  assertCan,
  audit,
  requireFeature,
  type DbOrTx,
  type TenantContext,
} from "@app/core";
import { GIFTS_RECORDS } from "../features.js";
import { GUEST_SIDES, type GuestSide } from "../guests.js";
import { isUuid, text, throwIfAny, type Issue } from "../input.js";
import { requireWedding } from "../weddings.js";
import { GIFTS_READ, GIFTS_WRITE } from "./permissions.js";

export const GIFT_METHODS = schema.GIFT_METHODS;
export const GIFT_STATUSES = schema.GIFT_STATUSES;
export type GiftMethod = (typeof GIFT_METHODS)[number];
export type GiftStatus = (typeof GIFT_STATUSES)[number];
export type GiftEntry = typeof schema.giftEntries.$inferSelect;

/** Update replaces every field, like `GuestInput`: an omitted `guestId` or `receivedOn` clears it. */
export type GiftInput = {
  guestId?: string | null;
  amount: number;
  currency?: string;
  method: GiftMethod;
  receivedOn?: string | null;
  side?: GuestSide;
  note?: string | null;
  payerName?: string | null;
};

export type GiftListFilter = { status?: GiftStatus; guestId?: string; batchId?: string };

export type GiftEntryView = GiftEntry & {
  guestName: string | null;
  guestCode: string | null;
  guestSide: GuestSide | null;
  guestGroup: string | null;
};

export const MAX_GIFT_AMOUNT = 1e12;

const ge = schema.giftEntries;
const g = schema.guests;

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function isRealDate(v: string): boolean {
  const m = DATE_RE.exec(v);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === v;
}

type Fields = {
  amount: number;
  currency: string | undefined;
  method: GiftMethod;
  receivedOn: string | null;
  side: GuestSide | undefined;
  note: string | null;
  payerName: string | null;
};

function fields(input: GiftInput, issues: Issue[]): Fields {
  const { amount } = input;
  if (!Number.isInteger(amount) || amount < 1 || amount > MAX_GIFT_AMOUNT) {
    issues.push({ path: "amount", message: "invalid" });
  }
  let currency: string | undefined;
  if (input.currency !== undefined) {
    if (typeof input.currency !== "string" || !/^[A-Z]{3}$/.test(input.currency)) {
      issues.push({ path: "currency", message: "invalid" });
    } else {
      currency = input.currency;
    }
  }
  if (!(GIFT_METHODS as readonly string[]).includes(input.method)) issues.push({ path: "method", message: "invalid" });
  let receivedOn: string | null = null;
  if (input.receivedOn !== undefined && input.receivedOn !== null) {
    if (typeof input.receivedOn === "string" && isRealDate(input.receivedOn)) receivedOn = input.receivedOn;
    else issues.push({ path: "receivedOn", message: "invalid" });
  }
  if (input.side !== undefined && !(GUEST_SIDES as readonly string[]).includes(input.side)) {
    issues.push({ path: "side", message: "invalid" });
  }
  const note = text(issues, "note", input.note, 500);
  const payerName = text(issues, "payerName", input.payerName, 200);
  return { amount, currency, method: input.method, receivedOn, side: input.side, note, payerName };
}

/** The tenant's guest, or NotFoundError for an unknown, malformed or foreign id. */
async function requireGuest(tx: DbOrTx, tenantId: string, id: unknown): Promise<{ id: string; side: GuestSide }> {
  if (!isUuid(id)) throw new NotFoundError("guest");
  const [row] = await tx
    .select({ id: g.id, side: g.side })
    .from(g)
    .where(and(eq(g.tenantId, tenantId), eq(g.id, id)));
  if (!row) throw new NotFoundError("guest");
  return { id: row.id, side: row.side as GuestSide };
}

function viewQuery(db: DbOrTx) {
  return db
    .select({
      entry: ge,
      guestName: g.displayName,
      guestCode: g.inviteCode,
      guestSide: g.side,
      guestGroup: g.groupLabel,
    })
    .from(ge)
    .leftJoin(g, and(eq(g.tenantId, ge.tenantId), eq(g.id, ge.guestId)));
}

type ViewRow = Awaited<ReturnType<typeof viewQuery>>[number];

function toView(r: ViewRow): GiftEntryView {
  return {
    ...r.entry,
    guestName: r.guestName,
    guestCode: r.guestCode,
    guestSide: r.guestSide as GuestSide | null,
    guestGroup: r.guestGroup,
  };
}

export async function createGiftEntry(ctx: TenantContext, input: GiftInput): Promise<GiftEntry> {
  assertCan(ctx, GIFTS_WRITE);
  await requireFeature(ctx, GIFTS_RECORDS);
  return recordGiftEntry(ctx, input);
}

/** Without the plan check, for the demo seed, which also runs where the workspace has no plan. Not exported from the package. */
export async function recordGiftEntry(ctx: TenantContext, input: GiftInput): Promise<GiftEntry> {
  assertCan(ctx, GIFTS_WRITE);
  return ctx.db.transaction(async (tx) => {
    const wedding = await requireWedding(tx, ctx.tenantId);
    const issues: Issue[] = [];
    const v = fields(input, issues);
    throwIfAny(issues);
    const guest = input.guestId == null ? null : await requireGuest(tx, ctx.tenantId, input.guestId);
    const [row] = await tx
      .insert(ge)
      .values({
        tenantId: ctx.tenantId,
        weddingId: wedding.id,
        guestId: guest?.id ?? null,
        amount: v.amount,
        currency: v.currency ?? wedding.currency,
        method: v.method,
        receivedOn: v.receivedOn,
        side: v.side ?? guest?.side ?? "both",
        note: v.note,
        payerName: v.payerName,
        source: "manual",
        status: "confirmed",
        matchedBy: guest ? "manual" : null,
      })
      .returning();
    // Ids and amount only: notes and payer names stay out of the audit log.
    await audit(tx, actorOf(ctx), {
      action: "gift.create",
      targetType: "gift",
      targetId: row!.id,
      summary: { amount: row!.amount, currency: row!.currency },
    });
    return row!;
  });
}

export async function updateGiftEntry(ctx: TenantContext, id: string, input: GiftInput): Promise<GiftEntry> {
  assertCan(ctx, GIFTS_WRITE);
  await requireFeature(ctx, GIFTS_RECORDS);
  if (!isUuid(id)) throw new NotFoundError("gift");
  return ctx.db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(ge)
      .where(and(eq(ge.tenantId, ctx.tenantId), eq(ge.id, id)))
      .for("update");
    if (!current) throw new NotFoundError("gift");
    const issues: Issue[] = [];
    const v = fields(input, issues);
    // The statement is the source of truth for the money of an imported row.
    if (current.source === "import" && (v.amount !== current.amount || (v.currency ?? current.currency) !== current.currency)) {
      issues.push({ path: "amount", message: "imported" });
    }
    throwIfAny(issues);
    const guest = input.guestId == null ? null : await requireGuest(tx, ctx.tenantId, input.guestId);
    // Keeping the same guest keeps how it was matched (a code match stays "code").
    const matchedBy = guest === null ? null : guest.id === current.guestId ? (current.matchedBy ?? "manual") : "manual";
    const [row] = await tx
      .update(ge)
      .set({
        guestId: guest?.id ?? null,
        amount: v.amount,
        currency: v.currency ?? current.currency,
        method: v.method,
        receivedOn: v.receivedOn,
        side: v.side ?? guest?.side ?? current.side,
        note: v.note,
        payerName: v.payerName,
        matchedBy,
        updatedAt: new Date(),
      })
      .where(and(eq(ge.tenantId, ctx.tenantId), eq(ge.id, id)))
      .returning();
    await audit(tx, actorOf(ctx), {
      action: "gift.update",
      targetType: "gift",
      targetId: id,
      summary: { amount: row!.amount, currency: row!.currency },
    });
    return row!;
  });
}

export async function deleteGiftEntry(ctx: TenantContext, id: string): Promise<void> {
  assertCan(ctx, GIFTS_WRITE);
  if (!isUuid(id)) throw new NotFoundError("gift");
  await ctx.db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(ge)
      .where(and(eq(ge.tenantId, ctx.tenantId), eq(ge.id, id)))
      .for("update");
    if (!current) throw new NotFoundError("gift");
    // Imported rows are statement facts: ignore them or undo the batch instead.
    if (current.source === "import") throw new InvalidStateError("gift_imported");
    await tx.delete(ge).where(and(eq(ge.tenantId, ctx.tenantId), eq(ge.id, id)));
    await audit(tx, actorOf(ctx), {
      action: "gift.delete",
      targetType: "gift",
      targetId: id,
      summary: { amount: current.amount, currency: current.currency },
    });
  });
}

export async function listGiftEntries(ctx: TenantContext, filter: GiftListFilter = {}): Promise<GiftEntryView[]> {
  assertCan(ctx, GIFTS_READ);
  const conds = [eq(ge.tenantId, ctx.tenantId)];
  if (filter.status !== undefined) conds.push(eq(ge.status, filter.status));
  if (filter.guestId !== undefined) {
    // A malformed id matches nothing; querying uuid columns with it would throw instead.
    if (!isUuid(filter.guestId)) return [];
    conds.push(eq(ge.guestId, filter.guestId));
  }
  if (filter.batchId !== undefined) {
    if (!isUuid(filter.batchId)) return [];
    conds.push(eq(ge.importBatchId, filter.batchId));
  }
  const rows = await viewQuery(ctx.db)
    .where(and(...conds))
    .orderBy(sql`${ge.receivedOn} desc nulls last`, desc(ge.createdAt), desc(ge.id));
  return rows.map(toView);
}

export async function getGiftEntry(ctx: TenantContext, id: string): Promise<GiftEntryView> {
  assertCan(ctx, GIFTS_READ);
  if (!isUuid(id)) throw new NotFoundError("gift");
  const [row] = await viewQuery(ctx.db).where(and(eq(ge.tenantId, ctx.tenantId), eq(ge.id, id)));
  if (!row) throw new NotFoundError("gift");
  return toView(row);
}
