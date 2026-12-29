import { and, asc, eq, inArray, isNotNull, isNull, notInArray, schema, sql, type Db } from "@app/db";
import { NotFoundError, actorOf, assertCan, audit, type DbOrTx, type TenantContext } from "@app/core";
import { isLocale, type Locale } from "@app/shared/locale";
import { isUuid, text, throwIfAny, type Issue } from "./input.js";
import { newInviteCode, normalizeInviteCode } from "./invite-code.js";
import { GUEST_TOKEN_RE, newGuestToken } from "./token.js";
import { requireWedding, type Wedding } from "./weddings.js";

export type Guest = typeof schema.guests.$inferSelect;
export type GuestWithEvents = Guest & { eventIds: string[] };
/** A guest as read by a caller: `token` is present only for a caller who can write guests. */
export type GuestView = Omit<GuestWithEvents, "token"> & { token?: string };
export type GuestSide = (typeof schema.GUEST_SIDES)[number];
export const GUEST_SIDES = schema.GUEST_SIDES;
export const MAX_PARTY_CAP = 50;

export type GuestInput = {
  displayName: string;
  furigana?: string | null;
  honorific?: string;
  greetingOverride?: string | null;
  side?: GuestSide;
  groupLabel?: string | null;
  partyCap?: number;
  locale?: Locale | null;
  /** The events the guest is invited to; replaces the previous list on update. */
  eventIds: string[];
};

const g = schema.guests;
const ge = schema.guestEvents;
const ev = schema.weddingEvents;

/** Column values for a guest row, or the issues found; omitted optional fields take their defaults. */
function guestValues(input: GuestInput, issues: Issue[]) {
  const displayName = text(issues, "displayName", input.displayName, 200, { required: true });
  const furigana = text(issues, "furigana", input.furigana, 200);
  const honorific = text(issues, "honorific", input.honorific, 50) ?? "";
  const greetingOverride = text(issues, "greetingOverride", input.greetingOverride, 500);
  const side = input.side ?? "both";
  if (!(GUEST_SIDES as readonly string[]).includes(side)) issues.push({ path: "side", message: "invalid" });
  const groupLabel = text(issues, "groupLabel", input.groupLabel, 100);
  const partyCap = input.partyCap ?? 1;
  if (!Number.isInteger(partyCap) || partyCap < 1 || partyCap > MAX_PARTY_CAP) {
    issues.push({ path: "partyCap", message: "invalid" });
  }
  const locale = input.locale ?? null;
  if (locale !== null && !isLocale(locale)) issues.push({ path: "locale", message: "invalid" });
  return { displayName: displayName ?? "", furigana, honorific, greetingOverride, side, groupLabel, partyCap, locale };
}

/** Deduplicated ids, each checked to be an event of the tenant; pushes `unknown_event` otherwise. */
async function checkEventIds(tx: DbOrTx, tenantId: string, ids: unknown, issues: Issue[]): Promise<string[]> {
  if (!Array.isArray(ids)) {
    issues.push({ path: "eventIds", message: "invalid" });
    return [];
  }
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  if (!unique.every(isUuid)) {
    issues.push({ path: "eventIds", message: "unknown_event" });
    return [];
  }
  const found = await tx
    .select({ id: ev.id })
    .from(ev)
    .where(and(eq(ev.tenantId, tenantId), inArray(ev.id, unique)));
  if (found.length !== unique.length) issues.push({ path: "eventIds", message: "unknown_event" });
  return unique;
}

/** Event ids per guest, in event display order. */
export async function eventIdsOf(db: DbOrTx, tenantId: string, guestIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>(guestIds.map((id) => [id, []]));
  if (guestIds.length === 0) return out;
  const rows = await db
    .select({ guestId: ge.guestId, eventId: ge.eventId })
    .from(ge)
    .innerJoin(ev, and(eq(ev.tenantId, ge.tenantId), eq(ev.id, ge.eventId)))
    .where(and(eq(ge.tenantId, tenantId), inArray(ge.guestId, guestIds)))
    .orderBy(asc(ev.sort), asc(ev.startsAt), asc(ev.id));
  for (const r of rows) out.get(r.guestId)?.push(r.eventId);
  return out;
}

async function withEvents(db: DbOrTx, tenantId: string, guest: Guest): Promise<GuestWithEvents> {
  return { ...guest, eventIds: (await eventIdsOf(db, tenantId, [guest.id])).get(guest.id) ?? [] };
}

// The token is the guest's only RSVP credential, so a read-only role (viewer) never receives it.
function forReader(ctx: TenantContext, guest: GuestWithEvents): GuestView {
  if (ctx.policy.can(ctx.role, "guests.write")) return guest;
  const { token: _token, ...rest } = guest;
  return rest;
}

export async function listGuests(ctx: TenantContext): Promise<GuestView[]> {
  assertCan(ctx, "guests.read");
  const rows = await ctx.db
    .select()
    .from(g)
    .where(eq(g.tenantId, ctx.tenantId))
    .orderBy(asc(g.createdAt), asc(g.displayName), asc(g.id));
  const events = await eventIdsOf(ctx.db, ctx.tenantId, rows.map((r) => r.id));
  return rows.map((r) => forReader(ctx, { ...r, eventIds: events.get(r.id) ?? [] }));
}

export async function getGuest(ctx: TenantContext, id: string): Promise<GuestView> {
  assertCan(ctx, "guests.read");
  if (!isUuid(id)) throw new NotFoundError("guest");
  const [row] = await ctx.db
    .select()
    .from(g)
    .where(and(eq(g.tenantId, ctx.tenantId), eq(g.id, id)));
  if (!row) throw new NotFoundError("guest");
  return forReader(ctx, await withEvents(ctx.db, ctx.tenantId, row));
}

/**
 * Serializes code assignment per tenant until the transaction ends, so two writers never pick the same
 * code from the same `taken` set. Must run on a transaction handle.
 */
export async function lockInviteCodes(tx: DbOrTx, tenantId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('guests.invite_code:' || ${tenantId}::text))`);
}

/** Every code in use by the tenant's guests (revoked ones included: the unique index counts them). */
export async function takenInviteCodes(tx: DbOrTx, tenantId: string): Promise<Set<string>> {
  const rows = await tx
    .select({ code: g.inviteCode })
    .from(g)
    .where(and(eq(g.tenantId, tenantId), isNotNull(g.inviteCode)));
  return new Set(rows.flatMap((r) => (r.code === null ? [] : [r.code])));
}

/** Hands out `count` fresh codes; the caller holds the `lockInviteCodes` lock. */
export async function newInviteCodes(tx: DbOrTx, tenantId: string, count: number): Promise<string[]> {
  const taken = await takenInviteCodes(tx, tenantId);
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    const code = newInviteCode(taken);
    taken.add(code);
    out.push(code);
  }
  return out;
}

export async function createGuest(ctx: TenantContext, input: GuestInput): Promise<GuestWithEvents> {
  assertCan(ctx, "guests.write");
  return ctx.db.transaction(async (tx) => {
    const wedding = await requireWedding(tx, ctx.tenantId);
    const issues: Issue[] = [];
    const values = guestValues(input, issues);
    const eventIds = await checkEventIds(tx, ctx.tenantId, input.eventIds, issues);
    throwIfAny(issues);
    await lockInviteCodes(tx, ctx.tenantId);
    const [inviteCode] = await newInviteCodes(tx, ctx.tenantId, 1);
    const [row] = await tx
      .insert(g)
      .values({ ...values, tenantId: ctx.tenantId, weddingId: wedding.id, token: newGuestToken(), inviteCode })
      .returning();
    if (eventIds.length > 0) {
      await tx.insert(ge).values(eventIds.map((eventId) => ({ tenantId: ctx.tenantId, guestId: row!.id, eventId })));
    }
    // Ids only: names and tokens stay out of the audit log.
    await audit(tx, actorOf(ctx), { action: "guest.create", targetType: "guest", targetId: row!.id });
    return withEvents(tx, ctx.tenantId, row!);
  });
}

/** Gives a code to every guest of the tenant that has none (guests seeded or created before codes existed). */
export async function assignMissingInviteCodes(ctx: TenantContext): Promise<number> {
  assertCan(ctx, "guests.write");
  return ctx.db.transaction(async (tx) => {
    await lockInviteCodes(tx, ctx.tenantId);
    const missing = await tx
      .select({ id: g.id })
      .from(g)
      .where(and(eq(g.tenantId, ctx.tenantId), isNull(g.inviteCode)))
      .orderBy(asc(g.createdAt), asc(g.id));
    if (missing.length === 0) return 0;
    const codes = await newInviteCodes(tx, ctx.tenantId, missing.length);
    for (const [i, m] of missing.entries()) {
      await tx
        .update(g)
        .set({ inviteCode: codes[i]! })
        .where(and(eq(g.tenantId, ctx.tenantId), eq(g.id, m.id), isNull(g.inviteCode)));
    }
    await audit(tx, actorOf(ctx), {
      action: "guest.assignInviteCodes",
      targetType: "guest",
      summary: { count: missing.length },
    });
    return missing.length;
  });
}

/** Guest of this tenant with that code, revoked ones included (gifts are facts); null for unusable input. */
export async function findGuestByInviteCode(ctx: TenantContext, raw: string): Promise<GuestView | null> {
  assertCan(ctx, "guests.read");
  const code = normalizeInviteCode(raw);
  if (code === null) return null;
  const [row] = await ctx.db
    .select()
    .from(g)
    .where(and(eq(g.tenantId, ctx.tenantId), eq(g.inviteCode, code)));
  if (!row) return null;
  return forReader(ctx, await withEvents(ctx.db, ctx.tenantId, row));
}

/** Replaces the guest's fields and invitations; answers for events no longer invited are deleted. */
export async function updateGuest(ctx: TenantContext, id: string, input: GuestInput): Promise<GuestWithEvents> {
  assertCan(ctx, "guests.write");
  if (!isUuid(id)) throw new NotFoundError("guest");
  return ctx.db.transaction(async (tx) => {
    const [locked] = await tx
      .select({ id: g.id })
      .from(g)
      .where(and(eq(g.tenantId, ctx.tenantId), eq(g.id, id)))
      .for("update");
    if (!locked) throw new NotFoundError("guest");
    const issues: Issue[] = [];
    const values = guestValues(input, issues);
    const eventIds = await checkEventIds(tx, ctx.tenantId, input.eventIds, issues);
    throwIfAny(issues);
    const [row] = await tx
      .update(g)
      .set(values)
      .where(and(eq(g.tenantId, ctx.tenantId), eq(g.id, id)))
      .returning();
    // No condition when the list is empty: every invitation and answer of the guest goes.
    const dropped = (col: typeof ge.eventId | typeof schema.rsvpEventAnswers.eventId) =>
      eventIds.length > 0 ? notInArray(col, eventIds) : undefined;
    await tx.delete(ge).where(and(eq(ge.tenantId, ctx.tenantId), eq(ge.guestId, id), dropped(ge.eventId)));
    const a = schema.rsvpEventAnswers;
    await tx.delete(a).where(and(eq(a.tenantId, ctx.tenantId), eq(a.guestId, id), dropped(a.eventId)));
    if (eventIds.length > 0) {
      await tx
        .insert(ge)
        .values(eventIds.map((eventId) => ({ tenantId: ctx.tenantId, guestId: id, eventId })))
        .onConflictDoNothing();
    }
    await audit(tx, actorOf(ctx), { action: "guest.update", targetType: "guest", targetId: id });
    return withEvents(tx, ctx.tenantId, row!);
  });
}

/** The guest's link stops working; the row and its answers stay for the dashboard history. */
export async function revokeGuest(ctx: TenantContext, id: string): Promise<Guest> {
  assertCan(ctx, "guests.write");
  if (!isUuid(id)) throw new NotFoundError("guest");
  return ctx.db.transaction(async (tx) => {
    const [row] = await tx
      .update(g)
      .set({ revokedAt: sql`coalesce(${g.revokedAt}, now())` })
      .where(and(eq(g.tenantId, ctx.tenantId), eq(g.id, id)))
      .returning();
    if (!row) throw new NotFoundError("guest");
    await audit(tx, actorOf(ctx), { action: "guest.revoke", targetType: "guest", targetId: id });
    return row;
  });
}

/** Issues a new link; the old token stops resolving at once. Returns the new token. */
export async function rotateGuestToken(ctx: TenantContext, id: string): Promise<string> {
  assertCan(ctx, "guests.write");
  if (!isUuid(id)) throw new NotFoundError("guest");
  return ctx.db.transaction(async (tx) => {
    const token = newGuestToken();
    const [row] = await tx
      .update(g)
      .set({ token })
      .where(and(eq(g.tenantId, ctx.tenantId), eq(g.id, id)))
      .returning({ id: g.id });
    if (!row) throw new NotFoundError("guest");
    await audit(tx, actorOf(ctx), { action: "guest.rotateToken", targetType: "guest", targetId: id });
    return token;
  });
}

/**
 * Public lookup (no tenant context): null for a malformed or unknown token, a revoked guest, or a
 * wedding that is not live or whose workspace is suspended. `lock` row-locks the guest inside the caller's transaction.
 */
export async function liveGuestByToken(
  db: DbOrTx,
  token: string,
  opts: { lock?: boolean } = {},
): Promise<{ guest: Guest; wedding: Wedding } | null> {
  if (typeof token !== "string" || !GUEST_TOKEN_RE.test(token)) return null;
  const w = schema.weddings;
  const query = db
    .select({ guest: g, wedding: w })
    .from(g)
    .innerJoin(w, and(eq(w.tenantId, g.tenantId), eq(w.id, g.weddingId)))
    .innerJoin(schema.tenants, eq(schema.tenants.id, g.tenantId))
    .where(
      and(
        eq(g.token, token),
        isNull(g.revokedAt),
        isNotNull(w.publishedAt),
        isNull(w.unpublishedAt),
        isNull(schema.tenants.suspendedAt),
      ),
    );
  const [row] = await (opts.lock ? query.for("update", { of: g }) : query);
  return row ?? null;
}

export async function findGuestByToken(db: Db, token: string): Promise<{ guest: Guest; wedding: Wedding } | null> {
  return liveGuestByToken(db, token);
}
