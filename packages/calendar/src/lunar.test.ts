import { describe, expect, it } from "vitest";
import { Solar } from "lunar-javascript";
import { toLunar, type LunarDate } from "./lunar.js";
import { ORACLE_EXCEPTIONS } from "./oracle-exceptions.js";

const DAY_MS = 86_400_000;

function isoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

describe("toLunar (Vietnam, UTC+7)", () => {
  it("puts Tết 1985 and 2007 on the Vietnamese dates, which differ from China", () => {
    expect(toLunar(1985, 1, 21, 7)).toEqual({ year: 1985, month: 1, day: 1, leap: false });
    expect(toLunar(2007, 2, 17, 7)).toEqual({ year: 2007, month: 1, day: 1, leap: false });
  });

  it("puts Tết 2026 on 2026-02-17", () => {
    expect(toLunar(2026, 2, 17, 7)).toEqual({ year: 2026, month: 1, day: 1, leap: false });
  });

  it("gives a different result at UTC+8 where the new moon falls after Vietnamese midnight", () => {
    expect(toLunar(2007, 2, 17, 8)).not.toEqual(toLunar(2007, 2, 17, 7));
  });

  it("rejects dates outside 1900-2100 and invalid input", () => {
    expect(() => toLunar(1899, 12, 31, 7)).toThrow(RangeError);
    expect(() => toLunar(2101, 1, 1, 7)).toThrow(RangeError);
    expect(() => toLunar(2026, 2, 30, 7)).toThrow(RangeError);
    expect(() => toLunar(2026, 13, 1, 7)).toThrow(RangeError);
    expect(() => toLunar(2026, 1, 1, Number.NaN)).toThrow(RangeError);
  });
});

describe("oracle: lunar-javascript at UTC+8, 1900-01-31..2100-12-31", () => {
  it("keeps the exception list short", () => {
    expect(ORACLE_EXCEPTIONS.length).toBeLessThanOrEqual(10);
    for (const e of ORACLE_EXCEPTIONS) {
      expect(e.reason.trim()).not.toBe("");
      expect(e.from <= e.to).toBe(true);
    }
  });

  it("matches every day outside the listed exceptions, and every listed day still differs", () => {
    const start = Date.UTC(1900, 0, 31);
    const end = Date.UTC(2100, 11, 31);
    const unexpected: string[] = [];
    const differing = new Set<string>();

    for (let ms = start; ms <= end; ms += DAY_MS) {
      const dt = new Date(ms);
      const y = dt.getUTCFullYear();
      const m = dt.getUTCMonth() + 1;
      const d = dt.getUTCDate();
      const o = Solar.fromYmd(y, m, d).getLunar();
      const expected: LunarDate = {
        year: o.getYear(),
        month: Math.abs(o.getMonth()),
        day: o.getDay(),
        leap: o.getMonth() < 0,
      };
      const actual = toLunar(y, m, d, 8);
      if (
        actual.year === expected.year &&
        actual.month === expected.month &&
        actual.day === expected.day &&
        actual.leap === expected.leap
      ) {
        continue;
      }
      const iso = isoDate(ms);
      differing.add(iso);
      const listed = ORACLE_EXCEPTIONS.some((e) => e.from <= iso && iso <= e.to);
      if (!listed && unexpected.length === 0) {
        unexpected.push(
          `${iso}: got ${JSON.stringify(actual)}, oracle ${JSON.stringify(expected)}`,
        );
      }
    }

    expect(unexpected, "first unexpected mismatch").toEqual([]);

    const stale: string[] = [];
    for (const e of ORACLE_EXCEPTIONS) {
      const [fy, fm, fd] = e.from.split("-").map(Number) as [number, number, number];
      const [ty, tm, td] = e.to.split("-").map(Number) as [number, number, number];
      for (let ms = Date.UTC(fy, fm - 1, fd); ms <= Date.UTC(ty, tm - 1, td); ms += DAY_MS) {
        if (!differing.has(isoDate(ms))) stale.push(`${e.from}..${e.to} (${isoDate(ms)})`);
      }
    }
    expect(stale, "exception days that no longer differ").toEqual([]);
  }, 60_000);
});
