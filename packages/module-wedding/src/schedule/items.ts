import { and, asc, eq, or, schema } from "@app/db";
import { ConflictError, NotFoundError, actorOf, assertCan, audit, type TenantContext } from "@app/core";
import type { EventKind } from "../events.js";
import { GUEST_SIDES, type GuestSide } from "../guests.js";
import { isUuid, text, throwIfAny, type Issue } from "../input.js";
import { requireWedding } from "../weddings.js";
import { SCHEDULE_READ, SCHEDULE_WRITE } from "./permissions.js";
import { SCHEDULE_PRESETS } from "./presets.js";

export type ScheduleItem = typeof schema.scheduleItems.$inferSelect;

export type ScheduleItemInput = {
  eventId: string | null;
  startsAt: Date;
  endsAt: Date | null;
  title: string;
  place?: string | null;
  owners?: string | null;
  side?: GuestSide;
  auspiciousNote?: string | null;
  notes?: string | null;
  sort?: number;
};

const si = schema.scheduleItems;
const MAX_SORT = 10000;

const isDate = (v: unknown): v is Date => v instanceof Date && !Number.isNaN(v.getTime());

/** Ordered by start time, then `sort`; `side` keeps that side's rows plus the shared (`both`) ones. */
export async function listScheduleItems(
  ctx: TenantContext,
  filter: { eventId?: string; side?: GuestSide } = {},
): Promise<ScheduleItem[]> {
  assertCan(ctx, SCHEDULE_READ);
  // Postgres rejects a malformed uuid with an error, so it is turned into not-found before the query.
  if (filter.eventId !== undefined && !isUuid(filter.eventId)) throw new NotFoundError("event");
  const conds = [eq(si.tenantId, ctx.tenantId)];
  if (filter.eventId !== undefined) conds.push(eq(si.eventId, filter.eventId));
  if (filter.side !== undefined) conds.push(or(eq(si.side, filter.side), eq(si.side, "both"))!);
  return ctx.db
    .select()
    .from(si)
    .where(and(...conds))
    .orderBy(asc(si.startsAt), asc(si.sort), asc(si.id));
}

/** Creates, or with `id` replaces, a schedule item; omitted optional fields take their defaults. */
export async function upsertScheduleItem(
  ctx: TenantContext,
  input: ScheduleItemInput & { id?: string },
): Promise<ScheduleItem> {
  assertCan(ctx, SCHEDULE_WRITE);
  if (input.id !== undefined && !isUuid(input.id)) throw new NotFoundError("schedule_item");
  return ctx.db.transaction(async (tx) => {
    const wedding = await requireWedding(tx, ctx.tenantId);
    const issues: Issue[] = [];
    const title = text(issues, "title", input.title, 200, { required: true });
    const place = text(issues, "place", input.place, 200);
    const owners = text(issues, "owners", input.owners, 300);
    const auspiciousNote = text(issues, "auspiciousNote", input.auspiciousNote, 300);
    const notes = text(issues, "notes", input.notes, 2000);
    const side = input.side ?? "both";
    if (!(GUEST_SIDES as readonly string[]).includes(side)) issues.push({ path: "side", message: "invalid" });
    const sort = input.sort;
    if (sort !== undefined && (!Number.isInteger(sort) || sort < 0 || sort > MAX_SORT)) issues.push({ path: "sort", message: "invalid" });
    if (!isDate(input.startsAt)) issues.push({ path: "startsAt", message: "required" });
    const endsAt = input.endsAt ?? null;
    if (endsAt !== null) {
      if (!isDate(endsAt)) issues.push({ path: "endsAt", message: "invalid" });
      else if (isDate(input.startsAt) && endsAt < input.startsAt) issues.push({ path: "endsAt", message: "before_start" });
    }
    const eventId = input.eventId ?? null;
    if (eventId !== null) {
      const ev = schema.weddingEvents;
      const found = isUuid(eventId)
        ? await tx
            .select({ id: ev.id })
            .from(ev)
            .where(and(eq(ev.tenantId, ctx.tenantId), eq(ev.id, eventId)))
            .limit(1)
        : [];
      if (found.length === 0) issues.push({ path: "eventId", message: "invalid" });
    }
    throwIfAny(issues);

    const values = {
      eventId,
      startsAt: input.startsAt,
      endsAt,
      title: title!,
      place,
      owners,
      side,
      auspiciousNote,
      notes,
      sort,
    };
    let row: ScheduleItem | undefined;
    if (input.id === undefined) {
      [row] = await tx
        .insert(si)
        .values({ ...values, tenantId: ctx.tenantId, weddingId: wedding.id })
        .returning();
    } else {
      [row] = await tx
        .update(si)
        .set(values)
        .where(and(eq(si.tenantId, ctx.tenantId), eq(si.id, input.id)))
        .returning();
      if (!row) throw new NotFoundError("schedule_item");
    }
    await audit(tx, actorOf(ctx), {
      action: input.id === undefined ? "schedule.create" : "schedule.update",
      targetType: "schedule_item",
      targetId: row!.id,
    });
    return row!;
  });
}

/** Inserts the event kind's run-of-show rows relative to its start; refuses when the event already has items. */
export async function applySchedulePreset(ctx: TenantContext, eventId: string): Promise<ScheduleItem[]> {
  assertCan(ctx, SCHEDULE_WRITE);
  if (!isUuid(eventId)) throw new NotFoundError("event");
  return ctx.db.transaction(async (tx) => {
    const wedding = await requireWedding(tx, ctx.tenantId);
    const ev = schema.weddingEvents;
    const [event] = await tx
      .select({ id: ev.id, kind: ev.kind, startsAt: ev.startsAt })
      .from(ev)
      .where(and(eq(ev.tenantId, ctx.tenantId), eq(ev.id, eventId)))
      .limit(1);
    if (!event) throw new NotFoundError("event");
    const existing = await tx
      .select({ id: si.id })
      .from(si)
      .where(and(eq(si.tenantId, ctx.tenantId), eq(si.eventId, eventId)))
      .limit(1);
    if (existing.length > 0) throw new ConflictError("schedule_not_empty");

    const preset = SCHEDULE_PRESETS[event.kind as EventKind];
    if (preset.length === 0) return [];
    const at = (offsetMin: number) => new Date(event.startsAt.getTime() + offsetMin * 60_000);
    const rows = await tx
      .insert(si)
      .values(
        preset.map((p, index) => ({
          tenantId: ctx.tenantId,
          weddingId: wedding.id,
          eventId,
          startsAt: at(p.offsetMin),
          endsAt: p.durationMin === null ? null : at(p.offsetMin + p.durationMin),
          title: wedding.defaultLocale === "ja" ? p.ja : p.vi,
          side: p.side,
          sort: index,
        })),
      )
      .returning();
    await audit(tx, actorOf(ctx), { action: "schedule.preset", targetType: "wedding_event", targetId: eventId });
    return rows.sort((a, b) => a.sort - b.sort);
  });
}

export async function deleteScheduleItem(ctx: TenantContext, id: string): Promise<void> {
  assertCan(ctx, SCHEDULE_WRITE);
  if (!isUuid(id)) throw new NotFoundError("schedule_item");
  await ctx.db.transaction(async (tx) => {
    const [row] = await tx
      .delete(si)
      .where(and(eq(si.tenantId, ctx.tenantId), eq(si.id, id)))
      .returning({ id: si.id });
    if (!row) throw new NotFoundError("schedule_item");
    await audit(tx, actorOf(ctx), { action: "schedule.delete", targetType: "schedule_item", targetId: id });
  });
}
