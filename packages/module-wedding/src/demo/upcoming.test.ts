import { rokuyo, toLunar } from "@app/calendar";
import { addDays, daysBetween, todayIn } from "@app/shared/dates";
import { describe, expect, it } from "vitest";
import { GIFT_DEMO_DATASETS } from "../gifts/seed.js";
import { DEMO_JP, DEMO_VN } from "./index.js";
import type { DemoDataset } from "./types.js";
import { demoShiftDays, upcomingDataset } from "./upcoming.js";

const ZONES = { vn: "Asia/Ho_Chi_Minh", jp: "Asia/Tokyo" } as const;
const at = (data: DemoDataset, now: string) => upcomingDataset(data, new Date(now), ZONES[data.market]);
const day = (iso: string) => iso.slice(0, 10);
const weekday = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();
const parts = (d: string) => d.split("-").map(Number) as [number, number, number];

describe("fixed VN sample", () => {
  it("holds the banquet on 19 December 2027 and no string still names the old date", () => {
    expect(day(DEMO_VN.events.find((e) => e.kind === "vn_tiec_cuoi")!.startsAt)).toBe("2027-12-19");
    const text = JSON.stringify([DEMO_VN, GIFT_DEMO_DATASETS.vn]);
    // The old date in any spelling, and its lunar date (12/11 Bính Ngọ).
    expect(text).not.toMatch(/2026|20\/12|12 tháng 11|Bính Ngọ/);
  });
});

describe("upcomingDataset", () => {
  it("VN: moves the whole wedding to a weekend after the new year, past Tết", () => {
    // Eight weeks on is 20 February 2027, whose lễ ăn hỏi two weeks earlier would fall on mùng 1 Tết.
    const data = at(DEMO_VN, "2026-12-22T03:00:00Z");
    expect(data.events.map((e) => day(e.startsAt))).toEqual(["2027-02-13", "2027-02-27", "2027-02-27", "2027-02-28"]);
    expect(data.events[3]).toMatchObject({ startsAt: "2027-02-28T18:30:00+07:00", doorsAt: "2027-02-28T17:30:00+07:00" });
    expect(data.events[1]!.schedule.map((s) => s.at)).toEqual([
      "2027-02-27T08:00:00+07:00",
      "2027-02-27T08:30:00+07:00",
      "2027-02-27T09:15:00+07:00",
    ]);
    expect(data.budget.find((b) => b.title === "Nhẫn vàng 18K")!.due).toBe("2027-02-09");
  });

  it("JP: moves the wedding and re-dates the letter to the month it is sent", () => {
    const data = at(DEMO_JP, "2027-11-10T03:00:00Z");
    expect(day(data.events[1]!.startsAt)).toBe("2028-01-08");
    expect(data.content.letter).toEqual({ season: "向寒の候", dateline: "令和九年十一月吉日" });
    expect(at(DEMO_JP, "2028-01-01T03:00:00Z").content.letter).toEqual({ season: "厳寒の候", dateline: "令和十年一月吉日" });
    expect(at(DEMO_JP, "2027-08-03T03:00:00Z").content.letter?.season).toBe("盛夏の候");
    expect(at(DEMO_JP, "2027-08-20T03:00:00Z").content.letter?.season).toBe("残暑の候");
  });

  it("counts from the calendar day in the wedding's own time zone", () => {
    // 16:30 UTC on Friday is already Saturday in Japan and still Friday in Vietnam.
    expect(todayIn(ZONES.jp, new Date("2027-06-04T16:30:00Z"))).toBe("2027-06-05");
    expect(day(at(DEMO_JP, "2027-06-04T16:30:00Z").events[1]!.startsAt)).toBe("2027-07-31");
  });

  it.each([DEMO_VN, DEMO_JP])("$market: on any day of six years the wedding is 8 to 10 weeks ahead on a fitting weekend", (data) => {
    const zone = ZONES[data.market];
    for (let i = 0, today = "2026-12-22"; i < 6 * 366; i++, today = addDays(today, 1)) {
      const now = new Date(`${today}T05:00:00Z`);
      const shift = demoShiftDays(data, now, zone);
      const wedding = addDays(data.weddingDay, shift);
      expect(Math.abs(shift % 7), today).toBe(0);
      expect(weekday(wedding), today).toBe(6);
      expect(daysBetween(today, wedding), today).toBeGreaterThanOrEqual(56);
      expect(daysBetween(today, wedding), today).toBeLessThanOrEqual(70);
      if (data.market === "jp") expect(rokuyo(...parts(wedding)), today).not.toBe("仏滅");
      else
        for (const e of data.events) {
          const l = toLunar(...parts(addDays(day(e.startsAt), shift)), 7);
          expect((l.month === 12 && l.day >= 29) || (l.month === 1 && l.day <= 3), `${today} ${e.key}`).toBe(false);
        }
    }
  });

  it("leaves the fixed dataset alone", () => {
    const before = JSON.stringify(DEMO_VN);
    at(DEMO_VN, "2026-12-22T03:00:00Z");
    expect(JSON.stringify(DEMO_VN)).toBe(before);
    expect(DEMO_VN.weddingDay).toBe("2027-12-18");
  });
});
