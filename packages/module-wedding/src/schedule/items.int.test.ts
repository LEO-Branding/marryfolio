import { and, eq, schema } from "@app/db";
import { ForbiddenError, NotFoundError, ValidationError } from "@app/core";
import { addMember, closeTestDb, testDb } from "@app/core/test";
import { afterAll, describe, expect, it } from "vitest";
import { upsertEvent } from "../events.js";
import { weddingCtx } from "../test-support.js";
import { deleteScheduleItem, listScheduleItems, upsertScheduleItem } from "./items.js";

const db = testDb();
afterAll(closeTestDb);

const t = (hhmm: string) => new Date(`2027-05-01T${hhmm}:00Z`);

async function issuesOf(p: Promise<unknown>): Promise<{ path: string; message: string }[]> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ValidationError) return e.issues;
    throw e;
  }
  throw new Error("expected a ValidationError");
}

describe("schedule items", () => {
  it("an update that omits sort keeps the stored sort", async () => {
    const { admin } = await weddingCtx(db);
    const row = await upsertScheduleItem(admin, { eventId: null, startsAt: t("09:00"), endsAt: null, title: "A", sort: 7 });
    const edited = await upsertScheduleItem(admin, { id: row.id, eventId: null, startsAt: t("09:00"), endsAt: null, title: "B" });
    expect(edited.sort).toBe(7);
    const reset = await upsertScheduleItem(admin, { id: row.id, eventId: null, startsAt: t("09:00"), endsAt: null, title: "B", sort: 2 });
    expect(reset.sort).toBe(2);
  });

  it("creates, lists in start order, updates, deletes, audits", async () => {
    const { admin } = await weddingCtx(db);
    const late = await upsertScheduleItem(admin, { eventId: null, startsAt: t("10:00"), endsAt: null, title: "  Tiệc  " });
    const early = await upsertScheduleItem(admin, {
      eventId: null,
      startsAt: t("07:00"),
      endsAt: t("08:00"),
      title: "Đón dâu",
      place: "Nhà gái",
      owners: "Anh Hùng",
      auspiciousNote: "Giờ Thìn",
      notes: "Mang hoa",
      sort: 3,
    });
    expect(late.title).toBe("Tiệc");
    expect(late.side).toBe("both");
    expect(late.sort).toBe(0);
    expect((await listScheduleItems(admin)).map((i) => i.id)).toEqual([early.id, late.id]);

    const updated = await upsertScheduleItem(admin, { id: late.id, eventId: null, startsAt: t("06:00"), endsAt: null, title: "Sớm" });
    expect(updated.id).toBe(late.id);
    expect((await listScheduleItems(admin)).map((i) => i.id)).toEqual([late.id, early.id]);

    await deleteScheduleItem(admin, early.id);
    expect((await listScheduleItems(admin)).map((i) => i.id)).toEqual([late.id]);
    await expect(deleteScheduleItem(admin, early.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(deleteScheduleItem(admin, "not-a-uuid")).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      upsertScheduleItem(admin, { id: "not-a-uuid", eventId: null, startsAt: t("06:00"), endsAt: null, title: "x" }),
    ).rejects.toBeInstanceOf(NotFoundError);

    const rows = await admin.db
      .select({ action: schema.auditEvents.action, targetId: schema.auditEvents.targetId })
      .from(schema.auditEvents)
      .where(and(eq(schema.auditEvents.tenantId, admin.tenantId)));
    const mine = rows.filter((r) => r.action.startsWith("schedule."));
    expect(mine.map((r) => r.action).sort()).toEqual(["schedule.create", "schedule.create", "schedule.delete", "schedule.update"]);
    expect(mine.find((r) => r.action === "schedule.delete")?.targetId).toBe(early.id);
  });

  it("rejects endsAt before startsAt with before_start and an event of another tenant with eventId invalid", async () => {
    const { admin } = await weddingCtx(db);
    const other = await weddingCtx(db);
    const foreign = await upsertEvent(other.admin, { kind: "vn_tiec_cuoi", startsAt: t("10:00") });
    expect(
      await issuesOf(upsertScheduleItem(admin, { eventId: null, startsAt: t("10:00"), endsAt: t("09:00"), title: "x" })),
    ).toContainEqual({ path: "endsAt", message: "before_start" });
    expect(
      await issuesOf(upsertScheduleItem(admin, { eventId: foreign.id, startsAt: t("10:00"), endsAt: null, title: "x" })),
    ).toContainEqual({ path: "eventId", message: "invalid" });
    const bad = await issuesOf(
      upsertScheduleItem(admin, {
        eventId: null,
        startsAt: new Date("nope"),
        endsAt: null,
        title: " ",
        side: "x" as never,
        sort: 10001,
      }),
    );
    expect(bad).toEqual(
      expect.arrayContaining([
        { path: "startsAt", message: "required" },
        { path: "title", message: "required" },
        { path: "side", message: "invalid" },
        { path: "sort", message: "invalid" },
      ]),
    );
    expect(await listScheduleItems(admin)).toEqual([]);
  });

  it("filters by event and distinguishes an unknown event from an invalid id", async () => {
    const { admin } = await weddingCtx(db);
    const ev = await upsertEvent(admin, { kind: "vn_tiec_cuoi", startsAt: t("10:00") });
    const a = await upsertScheduleItem(admin, { eventId: ev.id, startsAt: t("10:00"), endsAt: null, title: "a" });
    await upsertScheduleItem(admin, { eventId: null, startsAt: t("11:00"), endsAt: null, title: "b" });
    expect((await listScheduleItems(admin, { eventId: ev.id })).map((i) => i.id)).toEqual([a.id]);
    expect(await listScheduleItems(admin, { eventId: "00000000-0000-4000-8000-000000000000" })).toEqual([]);
    await expect(listScheduleItems(admin, { eventId: "nope" })).rejects.toBeInstanceOf(NotFoundError);
  });

  it("side filter keeps that side and both", async () => {
    const { admin } = await weddingCtx(db);
    const mk = (side: "groom" | "bride" | "both", hhmm: string) =>
      upsertScheduleItem(admin, { eventId: null, startsAt: t(hhmm), endsAt: null, title: side, side });
    const groom = await mk("groom", "07:00");
    await mk("bride", "08:00");
    const both = await mk("both", "09:00");
    expect((await listScheduleItems(admin, { side: "groom" })).map((i) => i.id)).toEqual([groom.id, both.id]);
    expect(await listScheduleItems(admin)).toHaveLength(3);
  });

  it("viewer lists but cannot write", async () => {
    const { admin } = await weddingCtx(db);
    const item = await upsertScheduleItem(admin, { eventId: null, startsAt: t("10:00"), endsAt: null, title: "x" });
    const viewer = await addMember(admin, "viewer");
    expect(await listScheduleItems(viewer)).toHaveLength(1);
    await expect(
      upsertScheduleItem(viewer, { eventId: null, startsAt: t("10:00"), endsAt: null, title: "y" }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(deleteScheduleItem(viewer, item.id)).rejects.toBeInstanceOf(ForbiddenError);
  });
});
