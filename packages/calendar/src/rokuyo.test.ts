import { describe, expect, it } from "vitest";
import { toLunar } from "./lunar.js";
import { rokuyo } from "./rokuyo.js";

const DAY_MS = 86_400_000;
const ORDER = ["大安", "赤口", "先勝", "友引", "先負", "仏滅"] as const;

function eachDay(year: number, fn: (y: number, m: number, d: number) => void): void {
  for (let ms = Date.UTC(year, 0, 1); ms < Date.UTC(year + 1, 0, 1); ms += DAY_MS) {
    const dt = new Date(ms);
    fn(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
  }
}

describe("rokuyo", () => {
  it.each([2026, 2027])("is 先勝 on 旧正月 %i (lunar 1/1 at UTC+9)", (year) => {
    const newYearDays: string[] = [];
    eachDay(year, (y, m, d) => {
      const l = toLunar(y, m, d, 9);
      if (l.month === 1 && l.day === 1 && !l.leap) {
        newYearDays.push(`${y}-${m}-${d}`);
        expect(rokuyo(y, m, d)).toBe("先勝");
      }
    });
    expect(newYearDays).toHaveLength(1);
  });

  it("follows (month + day) % 6 of the UTC+9 lunar date", () => {
    eachDay(2026, (y, m, d) => {
      const l = toLunar(y, m, d, 9);
      expect(rokuyo(y, m, d)).toBe(ORDER[(l.month + l.day) % 6]);
    });
  });
});
