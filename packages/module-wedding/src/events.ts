import { and, asc, eq, schema } from "@app/db";
import { NotFoundError, actorOf, assertCan, audit, type TenantContext } from "@app/core";
import type { Locale } from "@app/shared/locale";
import { isUuid, text, throwIfAny, type Issue } from "./input.js";
import { requireWedding, type Market } from "./weddings.js";

export type WeddingEvent = typeof schema.weddingEvents.$inferSelect;
export type EventKind = (typeof schema.WEDDING_EVENT_KINDS)[number];

export const EVENT_KINDS = {
  vn: ["vn_an_hoi", "vn_vu_quy", "vn_thanh_hon", "vn_tiec_cuoi", "other"],
  jp: ["jp_kyoshiki", "jp_hiroen", "jp_nijikai", "other"],
} as const satisfies Record<Market, readonly EventKind[]>;

// Used where the module itself writes text (RSVP mail, exports); page labels live in the web messages.
export const EVENT_KIND_LABELS: Record<Locale, Record<EventKind, string>> = {
  vi: {
    vn_an_hoi: "Lễ ăn hỏi",
    vn_vu_quy: "Lễ vu quy",
    vn_thanh_hon: "Lễ thành hôn",
    vn_tiec_cuoi: "Tiệc cưới",
    jp_kyoshiki: "Lễ cưới",
    jp_hiroen: "Tiệc cưới",
    jp_nijikai: "Tiệc sau cưới",
    other: "Sự kiện khác",
  },
  ja: {
    vn_an_hoi: "結納",
    vn_vu_quy: "嫁入りの儀",
    vn_thanh_hon: "結婚式",
    vn_tiec_cuoi: "披露宴",
    jp_kyoshiki: "挙式",
    jp_hiroen: "披露宴",
    jp_nijikai: "二次会",
    other: "その他",
  },
};

/** The event's own title, else its kind's label. */
export const eventLabel = (e: Pick<WeddingEvent, "title" | "kind">, locale: Locale): string =>
  e.title.trim() || EVENT_KIND_LABELS[locale][e.kind as EventKind] || e.kind;

export type EventInput = {
  kind: string;
  title?: string;
  startsAt: Date;
  doorsAt?: Date | null;
  venueName?: string;
  address?: string;
  mapUrl?: string | null;
  notes?: string | null;
  sort?: number;
  rsvpEnabled?: boolean;
  familyOnly?: boolean;
};

const ev = schema.weddingEvents;
const INT32 = 2 ** 31;

const isDate = (v: unknown): v is Date => v instanceof Date && !Number.isNaN(v.getTime());

function isHttpUrl(v: string): boolean {
  try {
    const u = new URL(v);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

export async function listEvents(ctx: TenantContext): Promise<WeddingEvent[]> {
  assertCan(ctx, "wedding.read");
  return ctx.db
    .select()
    .from(ev)
    .where(eq(ev.tenantId, ctx.tenantId))
    .orderBy(asc(ev.sort), asc(ev.startsAt), asc(ev.id));
}

/** Creates, or with `id` replaces, an event; omitted optional fields take their defaults. */
export async function upsertEvent(ctx: TenantContext, input: EventInput & { id?: string }): Promise<WeddingEvent> {
  assertCan(ctx, "wedding.write");
  if (input.id !== undefined && !isUuid(input.id)) throw new NotFoundError("event");
  return ctx.db.transaction(async (tx) => {
    const wedding = await requireWedding(tx, ctx.tenantId);
    const issues: Issue[] = [];
    const kinds: readonly string[] = EVENT_KINDS[wedding.market as Market];
    if (!kinds.includes(input.kind)) issues.push({ path: "kind", message: "invalid" });
    if (!isDate(input.startsAt)) issues.push({ path: "startsAt", message: "invalid" });
    const doorsAt = input.doorsAt ?? null;
    if (doorsAt !== null) {
      if (!isDate(doorsAt)) issues.push({ path: "doorsAt", message: "invalid" });
      else if (isDate(input.startsAt) && doorsAt > input.startsAt) issues.push({ path: "doorsAt", message: "after_start" });
    }
    const title = text(issues, "title", input.title, 200) ?? "";
    const venueName = text(issues, "venueName", input.venueName, 200) ?? "";
    const address = text(issues, "address", input.address, 500) ?? "";
    const mapUrl = text(issues, "mapUrl", input.mapUrl, 2000);
    if (mapUrl !== null && !isHttpUrl(mapUrl)) issues.push({ path: "mapUrl", message: "invalid" });
    const notes = text(issues, "notes", input.notes, 2000);
    const sort = input.sort ?? 0;
    if (!Number.isInteger(sort) || Math.abs(sort) >= INT32) issues.push({ path: "sort", message: "invalid" });
    const rsvpEnabled = input.rsvpEnabled ?? true;
    const familyOnly = input.familyOnly ?? false;
    if (typeof rsvpEnabled !== "boolean") issues.push({ path: "rsvpEnabled", message: "invalid" });
    if (typeof familyOnly !== "boolean") issues.push({ path: "familyOnly", message: "invalid" });
    throwIfAny(issues);

    const values = {
      kind: input.kind,
      title,
      startsAt: input.startsAt,
      doorsAt,
      venueName,
      address,
      mapUrl,
      notes,
      sort,
      rsvpEnabled,
      familyOnly,
    };
    let row: WeddingEvent | undefined;
    if (input.id === undefined) {
      [row] = await tx
        .insert(ev)
        .values({ ...values, tenantId: ctx.tenantId, weddingId: wedding.id })
        .returning();
    } else {
      [row] = await tx
        .update(ev)
        .set(values)
        .where(and(eq(ev.tenantId, ctx.tenantId), eq(ev.id, input.id)))
        .returning();
      if (!row) throw new NotFoundError("event");
    }
    await audit(tx, actorOf(ctx), {
      action: input.id === undefined ? "event.create" : "event.update",
      targetType: "wedding_event",
      targetId: row!.id,
    });
    return row!;
  });
}

/** Also removes the event's invitations, answers and schedule items (FK cascade). */
export async function deleteEvent(ctx: TenantContext, id: string): Promise<void> {
  assertCan(ctx, "wedding.write");
  if (!isUuid(id)) throw new NotFoundError("event");
  await ctx.db.transaction(async (tx) => {
    const [row] = await tx
      .delete(ev)
      .where(and(eq(ev.tenantId, ctx.tenantId), eq(ev.id, id)))
      .returning({ id: ev.id });
    if (!row) throw new NotFoundError("event");
    await audit(tx, actorOf(ctx), { action: "event.delete", targetType: "wedding_event", targetId: id });
  });
}
