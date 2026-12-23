import { describe, expect, it } from "vitest";
import { GIFT_DEMO_DATASETS } from "./seed.js";

describe("gift demo dataset", () => {
  it.each(Object.entries(GIFT_DEMO_DATASETS))("%s: every code fits the invite-code alphabet and is unique", (_market, data) => {
    const codes = Object.values(data.codes);
    for (const code of codes) expect(code).toMatch(/^[2-9A-HJKMNP-TV-Z]{5}$/);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it.each(Object.entries(GIFT_DEMO_DATASETS))("%s: cash notes only cite the code of their own guest", (_market, data) => {
    for (const c of data.cash) {
      const cited = /(?:mã|受付) ([A-Z0-9]{5})/.exec(c.note)?.[1];
      if (cited) expect(cited).toBe(data.codes[c.guest]);
    }
  });
});
