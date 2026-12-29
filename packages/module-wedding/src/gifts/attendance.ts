import { and, eq, schema, sql } from "@app/db";
import { NotFoundError, actorOf, assertCan, audit, requireFeature, type TenantContext } from "@app/core";
import { GIFTS_RECORDS } from "../features.js";
import { isUuid } from "../input.js";

/** Records (or clears) that a guest turned up at an event; the guest must be invited to it. */
export async function setAttendance(
  ctx: TenantContext,
  guestId: string,
  eventId: string,
  attended: boolean,
): Promise<void> {
  // Attendance is guest data, not money, so it needs guests.write; the reception desk page that offers it is
  // gated by GIFTS_WRITE.
  assertCan(ctx, "guests.write");
  // Only the reception desk records attendance, and the desk belongs to the gift ledger.
  await requireFeature(ctx, GIFTS_RECORDS);
  if (!isUuid(guestId) || !isUuid(eventId)) throw new NotFoundError("guest_event");
  const gev = schema.guestEvents;
  await ctx.db.transaction(async (tx) => {
    // Checking in twice keeps the first time.
    const rows = await tx
      .update(gev)
      .set({ attendedAt: attended ? sql`coalesce(${gev.attendedAt}, now())` : null })
      .where(and(eq(gev.tenantId, ctx.tenantId), eq(gev.guestId, guestId), eq(gev.eventId, eventId)))
      .returning({ id: gev.id });
    if (rows.length === 0) throw new NotFoundError("guest_event");
    await audit(tx, actorOf(ctx), {
      action: "guest.attendance",
      targetType: "guest",
      targetId: guestId,
      summary: { eventId, attended },
    });
  });
}

/** When the guest was checked in per event (null = invited, not yet arrived). */
export async function guestAttendance(ctx: TenantContext, guestId: string): Promise<Map<string, Date | null>> {
  assertCan(ctx, "guests.read");
  if (!isUuid(guestId)) throw new NotFoundError("guest");
  const gev = schema.guestEvents;
  const rows = await ctx.db
    .select({ eventId: gev.eventId, attendedAt: gev.attendedAt })
    .from(gev)
    .where(and(eq(gev.tenantId, ctx.tenantId), eq(gev.guestId, guestId)));
  return new Map(rows.map((r) => [r.eventId, r.attendedAt]));
}
