import { describe, expect, it } from "vitest";
import { GIFT_DEMO_DATASETS } from "../gifts/seed.js";
import { GUEST_TOKEN_RE } from "../token.js";
import { DEMO_JP, DEMO_VN, demoDatasetFor } from "./index.js";
import type { DemoDataset, DemoGuest } from "./types.js";

const seats = (gs: DemoGuest[]) => gs.reduce((n, g) => n + g.partyCap, 0);
const yes = (g: DemoGuest) => typeof g.answer === "number";

describe.each([
  ["vn", DEMO_VN, "demo-vn-"],
  ["jp", DEMO_JP, "demo-jp-"],
] as [string, DemoDataset, string][])("%s demo dataset", (market, data, prefix) => {
  it("has the market, four events and unique guest names and keys", () => {
    expect(data.market).toBe(market);
    expect(data.events).toHaveLength(4);
    expect(new Set(data.guests.map((g) => g.displayName)).size).toBe(data.guests.length);
    expect(new Set(data.guests.map((g) => g.key)).size).toBe(data.guests.length);
    expect(new Set(data.events.map((e) => e.key)).size).toBe(data.events.length);
  });

  it("matches the gift seed's invite-code table in both directions", () => {
    const codes = Object.keys(GIFT_DEMO_DATASETS[market as "vn" | "jp"].codes).sort();
    expect(data.guests.map((g) => g.displayName).sort()).toEqual(codes);
  });

  it("gives every guest a 43-char unique token with the market prefix", () => {
    const tokens = data.guests.map((g) => data.tokenOf(g.key));
    for (const t of tokens) {
      expect(t).toMatch(GUEST_TOKEN_RE);
      expect(t.startsWith(prefix)).toBe(true);
    }
    expect(new Set(tokens).size).toBe(tokens.length);
  });

  it("refuses a key that does not fit in 43 chars", () => {
    expect(() => data.tokenOf("x".repeat(40))).toThrow();
  });

  it("keeps every run-of-show line on its event's local day, near the event start", () => {
    for (const e of data.events) {
      const earliest = Date.parse(e.doorsAt ?? e.startsAt) - 3_600_000;
      expect(e.schedule.length).toBeGreaterThan(0);
      for (const s of e.schedule) {
        expect(s.at.slice(0, 10), `${e.key} ${s.at}`).toBe(e.startsAt.slice(0, 10));
        expect(s.at.slice(19), `${e.key} ${s.at}`).toBe(e.startsAt.slice(19));
        expect(Date.parse(s.at), `${e.key} ${s.at}`).toBeGreaterThanOrEqual(earliest);
      }
    }
  });

  it("uses integer budget amounts with paid never above the actual or estimate", () => {
    for (const b of data.budget) {
      for (const n of [b.estimate, b.actual ?? 0, b.paid]) expect(Number.isInteger(n)).toBe(true);
      expect(b.paid).toBeLessThanOrEqual(b.actual ?? b.estimate);
      if (b.due) expect(b.due).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
});

describe("VN dataset", () => {
  const g = DEMO_VN.guests;
  it("has 24 households, 55 seats and the Ruling 1 answers", () => {
    expect(g).toHaveLength(24);
    expect(seats(g)).toBe(55);
    expect(g.filter(yes).reduce((n, x) => n + (x.answer as number), 0)).toBe(38);
    expect(g.filter((x) => x.answer === null)).toHaveLength(5);
    expect(g.filter((x) => x.answer === "no")).toHaveLength(3);
    expect(g.find((x) => x.key === "hana")).toMatchObject({ answer: null, honorific: "", locale: "ja" });
  });
  it("has 7 budget rows and the template", () => {
    expect(DEMO_VN.budget).toHaveLength(7);
    expect(DEMO_VN.templateId).toBe("vn-lich-son");
    expect(DEMO_VN.slug).toBe("minhkhoa-thuha");
    expect(DEMO_VN.title).toBe("Khoa & Hà");
    expect(DEMO_VN.budget.find((b) => b.category === "Tiệc cưới")).toMatchObject({ paid: 40_000_000, actual: null });
  });
  it("applies Ruling 4 invitations", () => {
    const by = (kind: string) => g.filter(DEMO_VN.events.find((e) => e.kind === kind)!.invite);
    expect(by("vn_tiec_cuoi")).toHaveLength(24);
    expect(by("vn_an_hoi").every((x) => x.groupLabel.startsWith("Họ hàng"))).toBe(true);
    expect(by("vn_an_hoi")).toHaveLength(6);
    expect(DEMO_VN.events.filter((e) => e.rsvpEnabled).map((e) => e.kind)).toEqual(["vn_tiec_cuoi"]);
    expect(DEMO_VN.events.filter((e) => e.seedAnswers).map((e) => e.kind)).toEqual(["vn_tiec_cuoi"]);
    expect(DEMO_VN.guests.filter((x) => x.message).map((x) => x.key)).toEqual(["nam"]);
    expect(DEMO_VN.events.filter((e) => e.familyOnly).map((e) => e.kind)).toEqual(["vn_an_hoi", "vn_vu_quy"]);
  });
});

describe("JP dataset", () => {
  const g = DEMO_JP.guests;
  it("has 26 households, 32 seats, 25 attending seats", () => {
    expect(g).toHaveLength(26);
    expect(seats(g)).toBe(32);
    expect(g.filter(yes)).toHaveLength(20);
    expect(g.filter(yes).reduce((n, x) => n + (x.answer as number), 0)).toBe(25);
    expect(g.filter((x) => x.answer === null)).toHaveLength(3);
    expect(g.filter((x) => x.answer === "no")).toHaveLength(3);
  });
  it("has 6 budget rows, the template and furigana for every Japanese name", () => {
    expect(DEMO_JP.budget).toHaveLength(6);
    expect(DEMO_JP.templateId).toBe("jp-yui");
    expect(DEMO_JP.slug).toBe("kenta-misaki");
    expect(DEMO_JP.title).toBe("健太 & 美紗");
    for (const x of g) {
      if (x.displayName.startsWith("Nguyễn")) expect(x.furigana).toBeUndefined();
      else expect(x.furigana).toMatch(/^[ぁ-ん]+ [ぁ-ん]+$/);
    }
    expect(g.find((x) => x.displayName === "Nguyễn Minh Thư")).toMatchObject({ locale: "vi", groupLabel: "留学時代の友人" });
  });
  it("gives only the two 主賓 an address", () => {
    expect(g.filter((x) => x.address).map((x) => x.displayName)).toEqual(["山田 太郎", "加藤 真理"]);
  });
  it("applies Ruling 4 invitations", () => {
    const ev = (kind: string, title?: string) =>
      DEMO_JP.events.find((e) => e.kind === kind && (!title || e.title === title))!;
    const inv = (e: ReturnType<typeof ev>) => g.filter(e.invite);
    expect(inv(ev("other", "顔合わせ食事会")).every((x) => x.groupLabel.includes("親族"))).toBe(true);
    expect(inv(ev("other", "顔合わせ食事会"))).toHaveLength(6);
    expect(inv(ev("jp_kyoshiki"))).toHaveLength(26);
    expect(inv(ev("jp_hiroen"))).toHaveLength(26);
    expect(inv(ev("jp_nijikai"))).toHaveLength(17);
    expect(ev("other").familyOnly).toBe(true);
    expect(ev("other").rsvpEnabled).toBe(false);
    // The 二次会 is RSVP-enabled but stays unanswered in the seed.
    expect(DEMO_JP.events.filter((e) => e.seedAnswers).map((e) => e.kind)).toEqual(["jp_kyoshiki", "jp_hiroen"]);
    expect(ev("jp_nijikai").notes).toBe("会費制 男性 8,000円 / 女性 7,000円");
  });
});

describe("demoDatasetFor", () => {
  it("picks by timezone", () => {
    expect(demoDatasetFor("Asia/Tokyo")).toBe(DEMO_JP);
    expect(demoDatasetFor("Asia/Ho_Chi_Minh")).toBe(DEMO_VN);
  });
  it("ignores the case of the zone name", () => {
    expect(demoDatasetFor("asia/tokyo")).toBe(DEMO_JP);
  });
});
