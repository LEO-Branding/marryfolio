import { and, eq, schema } from "@app/db";
import { ConflictError } from "@app/core";
import { closeTestDb, testDb } from "@app/core/test";
import { afterAll, describe, expect, it } from "vitest";
import { upsertEvent } from "../events.js";
import { weddingCtx } from "../test-support.js";
import { applySchedulePreset, listScheduleItems } from "./items.js";
import { SCHEDULE_PRESETS, hasSchedulePreset } from "./presets.js";

const db = testDb();
afterAll(closeTestDb);

describe("hasSchedulePreset", () => {
  it("is false for a kind with an empty preset and true for one with rows", () => {
    expect(hasSchedulePreset("other")).toBe(false);
    expect(hasSchedulePreset("vn_tiec_cuoi")).toBe(true);
  });
});

describe("schedule presets", () => {
  it("applies the kind's preset in the wedding locale, relative to start", async () => {
    const { admin } = await weddingCtx(db);
    const ev = await upsertEvent(admin, { kind: "vn_tiec_cuoi", startsAt: new Date("2027-05-01T10:00:00Z") });
    const rows = await applySchedulePreset(admin, ev.id);
    expect(rows).toHaveLength(5);
    expect(rows[0]!.startsAt.toISOString()).toBe("2027-05-01T09:00:00.000Z");
    expect(rows[0]!.endsAt?.toISOString()).toBe("2027-05-01T10:00:00.000Z");
    expect(rows[0]!.title).toBe("Đón khách, chụp ảnh");
    expect(rows[4]!.endsAt).toBeNull();
    expect(rows.map((r) => r.sort)).toEqual([0, 1, 2, 3, 4]);
    expect((await listScheduleItems(admin, { eventId: ev.id })).map((r) => r.id)).toEqual(rows.map((r) => r.id));

    const audits = await admin.db
      .select({ targetType: schema.auditEvents.targetType, targetId: schema.auditEvents.targetId })
      .from(schema.auditEvents)
      .where(and(eq(schema.auditEvents.tenantId, admin.tenantId), eq(schema.auditEvents.action, "schedule.preset")));
    expect(audits).toEqual([{ targetType: "wedding_event", targetId: ev.id }]);
  });

  it("uses the Japanese titles for a ja wedding", async () => {
    const { admin } = await weddingCtx(db, "jp");
    const ev = await upsertEvent(admin, { kind: "jp_nijikai", startsAt: new Date("2027-05-01T10:00:00Z") });
    const rows = await applySchedulePreset(admin, ev.id);
    expect(rows.map((r) => r.title)).toEqual(["受付", "二次会"]);
  });

  it("refuses when the event already has items", async () => {
    const { admin } = await weddingCtx(db);
    const ev = await upsertEvent(admin, { kind: "vn_vu_quy", startsAt: new Date("2027-05-01T10:00:00Z") });
    await applySchedulePreset(admin, ev.id);
    await expect(applySchedulePreset(admin, ev.id)).rejects.toBeInstanceOf(ConflictError);
  });

  it("every preset list has vi and ja non-empty and ascending offsets", () => {
    for (const list of Object.values(SCHEDULE_PRESETS)) {
      list.forEach((p, i) => {
        expect(p.vi.length).toBeGreaterThan(0);
        expect(p.ja.length).toBeGreaterThan(0);
        if (i > 0) expect(p.offsetMin).toBeGreaterThan(list[i - 1]!.offsetMin);
      });
    }
    expect(SCHEDULE_PRESETS.other).toEqual([]);
  });
});
