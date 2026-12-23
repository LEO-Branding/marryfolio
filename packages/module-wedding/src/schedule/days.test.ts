import { describe, expect, it } from "vitest";
import { groupScheduleByDay } from "./days.js";
import type { ScheduleItem } from "./items.js";

const item = (iso: string, title: string): ScheduleItem =>
  ({ id: title, startsAt: new Date(iso), title, sort: 0 }) as unknown as ScheduleItem;

const vn = { timeZone: "Asia/Ho_Chi_Minh", market: "vn", locale: "vi" } as const;
const jp = { timeZone: "Asia/Tokyo", market: "jp", locale: "ja" } as const;

describe("groupScheduleByDay", () => {
  it("groups by tenant-local day", () => {
    const days = groupScheduleByDay(
      [item("2026-10-17T17:30:00Z", "c"), item("2026-10-17T02:00:00Z", "a"), item("2026-10-17T16:30:00Z", "b")],
      vn,
    );
    expect(days.map((d) => d.date)).toEqual(["2026-10-17", "2026-10-18"]);
    expect(days[0]!.items.map((i) => i.title)).toEqual(["a", "b"]);
    expect(days[1]!.items.map((i) => i.title)).toEqual(["c"]);
    expect(days[0]!.dateLabel).toBe("17/10/2026");
  });

  it("vn shows the lunar label", () => {
    const [day] = groupScheduleByDay([item("2026-10-17T02:00:00Z", "a")], vn);
    expect(day!.lunarLabel).toBe("ngày 8 tháng 9 năm Bính Ngọ");
    expect(day!.rokuyo).toBeNull();
    expect(day!.taian).toBe(false);
  });

  it("vn shows a leap month", () => {
    const [day] = groupScheduleByDay([item("2025-07-25T02:00:00Z", "a")], vn);
    expect(day!.lunarLabel).toBe("ngày 1 tháng 6 nhuận năm Ất Tỵ");
  });

  it("vn read in ja shows the lunar date in Japanese", () => {
    const [day] = groupScheduleByDay([item("2026-10-17T02:00:00Z", "a")], { ...vn, locale: "ja" });
    expect(day!.lunarLabel).toBe("旧暦9月8日");
    const [leap] = groupScheduleByDay([item("2025-07-25T02:00:00Z", "a")], { ...vn, locale: "ja" });
    expect(leap!.lunarLabel).toBe("旧暦閏6月1日");
  });

  it("jp shows rokuyo and flags 大安", () => {
    const [a] = groupScheduleByDay([item("2026-10-17T02:00:00Z", "a")], jp);
    expect(a!.rokuyo).toBe("先負");
    expect(a!.taian).toBe(false);
    expect(a!.lunarLabel).toBeNull();
    const [b] = groupScheduleByDay([item("2026-10-19T02:00:00Z", "b")], jp);
    expect(b!.rokuyo).toBe("大安");
    expect(b!.taian).toBe(true);
    expect(b!.lunarLabel).toBeNull();
  });
});
