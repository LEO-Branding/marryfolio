// What a print card needs: the published wedding, its events and the live guests with their invited events.
// Print shows every guest's code and personal link, so it is gated on GUESTS_PRINT (couple only)
// and on the guests.printSets feature.
import { and, asc, eq, isNull, schema } from "@app/db";
import { NotFoundError, assertCan, requireFeature, type TenantContext } from "@app/core";
import type { WeddingEvent } from "../events.js";
import { GUESTS_PRINT_SETS } from "../features.js";
import { eventIdsOf, type Guest } from "../guests.js";
import { isUuid } from "../input.js";
import { isLive, requireWedding, type Wedding } from "../weddings.js";
import { GUESTS_PRINT } from "./permissions.js";

export type PrintGuest = Guest & { eventIds: string[] };

/** `not_published`: a printed QR must open a live page, so there is nothing to print before publishing. */
export type PrintSource =
  | { kind: "not_published" }
  | { kind: "ok"; wedding: Wedding; events: WeddingEvent[]; timeZone: string; guests: PrintGuest[] };

const g = schema.guests;
const ev = schema.weddingEvents;

/**
 * The print source for the whole guest list, or for one guest when `guestId` is given (NotFoundError for an
 * unknown, other-tenant or revoked guest). Revoked guests are never printed; tokens are the current ones.
 */
export async function loadPrintSource(ctx: TenantContext, opts: { guestId?: string } = {}): Promise<PrintSource> {
  assertCan(ctx, GUESTS_PRINT);
  await requireFeature(ctx, GUESTS_PRINT_SETS);
  if (opts.guestId !== undefined && !isUuid(opts.guestId)) throw new NotFoundError("guest");
  const wedding = await requireWedding(ctx.db, ctx.tenantId);
  if (opts.guestId !== undefined) {
    const [row] = await ctx.db
      .select({ id: g.id })
      .from(g)
      .where(and(eq(g.tenantId, ctx.tenantId), eq(g.id, opts.guestId), isNull(g.revokedAt)));
    if (!row) throw new NotFoundError("guest");
  }
  if (!isLive(wedding)) return { kind: "not_published" };

  const events = await ctx.db
    .select()
    .from(ev)
    .where(and(eq(ev.tenantId, ctx.tenantId), eq(ev.weddingId, wedding.id)))
    .orderBy(asc(ev.sort), asc(ev.startsAt), asc(ev.id));
  const filters = [eq(g.tenantId, ctx.tenantId), isNull(g.revokedAt)];
  if (opts.guestId !== undefined) filters.push(eq(g.id, opts.guestId));
  const rows = await ctx.db
    .select()
    .from(g)
    .where(and(...filters))
    .orderBy(asc(g.createdAt), asc(g.displayName), asc(g.id));
  const invited = await eventIdsOf(ctx.db, ctx.tenantId, rows.map((r) => r.id));
  return {
    kind: "ok",
    wedding,
    events,
    timeZone: ctx.timezone,
    guests: rows.map((r) => ({ ...r, eventIds: invited.get(r.id) ?? [] })),
  };
}
