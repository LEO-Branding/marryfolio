import { afterAll, describe, expect, it } from "vitest";
import { closeTestDb, testDb } from "@app/core/test";
import { upsertEvent } from "../events.js";
import { weddingCtx } from "../test-support.js";
import { scheduleExport } from "./export.js";
import { upsertScheduleItem } from "./items.js";

const db = testDb();
afterAll(closeTestDb);

describe("schedule.all export", () => {
  it("schedule.all rows are tenant-scoped, ordered, labelled", async () => {
    const { admin } = await weddingCtx(db);
    const other = await weddingCtx(db);
    const event = await upsertEvent(admin, { kind: "vn_tiec_cuoi", startsAt: new Date("2027-05-01T10:00:00Z") });
    await upsertScheduleItem(admin, {
      eventId: event.id,
      startsAt: new Date("2027-05-01T10:30:00Z"),
      endsAt: new Date("2027-05-01T11:00:00Z"),
      title: "Tiệc",
      side: "both",
    });
    await upsertScheduleItem(admin, {
      eventId: null,
      startsAt: new Date("2027-05-01T01:00:00Z"),
      endsAt: null,
      title: "Đón dâu",
      place: "Nhà gái",
      side: "groom",
    });
    await upsertScheduleItem(other.admin, {
      eventId: null,
      startsAt: new Date("2027-05-01T02:00:00Z"),
      endsAt: null,
      title: "Của người khác",
    });

    const rows = await scheduleExport.rows(admin);
    expect(rows.map((r) => r.title)).toEqual(["Đón dâu", "Tiệc"]);
    expect(rows[0]).toMatchObject({
      date: new Date("2027-05-01T01:00:00Z"),
      start: "08:00",
      end: "",
      event: "",
      place: "Nhà gái",
      side: "Nhà trai",
    });
    expect(rows[0]!.calendar).toMatch(/\S/);
    expect(rows[1]).toMatchObject({ start: "17:30", end: "18:00", side: "Chung" });
    expect(rows[1]!.event).toMatch(/\S/);
    expect(await scheduleExport.rows(admin, { limit: 1 })).toHaveLength(1);
    // The requester's locale picks the cell language.
    const ja = await scheduleExport.rows(admin, { locale: "ja" });
    expect(ja.map((r) => r.side)).toEqual(["新郎側", "両家"]);
  });

  it("a jp wedding's calendar column is the rokuyo", async () => {
    const { admin } = await weddingCtx(db, "jp");
    await upsertScheduleItem(admin, {
      eventId: null,
      startsAt: new Date("2027-05-01T01:00:00Z"),
      endsAt: null,
      title: "挙式",
    });
    const [row] = await scheduleExport.rows(admin);
    expect(row!.calendar).toMatch(/^(大安|赤口|先勝|友引|先負|仏滅)$/);
  });
});
