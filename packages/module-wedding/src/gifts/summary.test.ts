import { describe, expect, it } from "vitest";
import { summarizeGifts, type SummaryInput } from "./summary.js";

type G = SummaryInput["guests"][number];
const guest = (id: string, side: G["side"], groupLabel: string | null, o: Partial<G> = {}): G => ({
  id,
  side,
  groupLabel,
  revoked: false,
  rsvpYes: false,
  attended: false,
  ...o,
});

const input: SummaryInput = {
  guests: [
    guest("g1", "groom", "Bạn", { rsvpYes: true, attended: true }),
    guest("g2", "bride", null, { rsvpYes: true }),
    guest("g3", "both", "Bạn"),
    guest("g4", "groom", "Họ hàng", { revoked: true, rsvpYes: true }),
  ],
  entries: [
    { guestId: "g1", side: "groom", amount: 500000, currency: "VND", status: "confirmed" },
    { guestId: "g1", side: "groom", amount: 100000, currency: "VND", status: "confirmed" },
    { guestId: "g2", side: "bride", amount: 30000, currency: "JPY", status: "confirmed" },
    { guestId: "g4", side: "groom", amount: 200000, currency: "VND", status: "confirmed" },
    { guestId: "g3", side: "both", amount: 999, currency: "VND", status: "needs_review" },
    { guestId: "g3", side: "both", amount: 888, currency: "VND", status: "ignored" },
    { guestId: null, side: "bride", amount: 50000, currency: "VND", status: "confirmed" },
  ],
};

describe("summarizeGifts", () => {
  const s = summarizeGifts(input);

  it("counts only confirmed money and flags the review queue", () => {
    expect(s.overall).toEqual({
      key: "",
      invited: 3,
      rsvpYes: 2,
      attended: 1,
      gifted: 3,
      totals: { VND: 850000, JPY: 30000 },
    });
    expect(s.reviewCount).toBe(1);
    expect(s.unknownGiver).toEqual({ VND: 50000 });
  });

  it("side totals plus the unknown-sender money add up to the overall total", () => {
    const sum: Record<string, number> = {};
    for (const t of [...s.bySide.map((r) => r.totals), s.unknownGiver])
      for (const [cur, n] of Object.entries(t)) sum[cur] = (sum[cur] ?? 0) + n;
    expect(sum).toEqual(s.overall.totals);
  });

  it("groups by side in fixed order and keeps unlinked money out of every side row", () => {
    expect(s.bySide.map((r) => r.key)).toEqual(["groom", "bride", "both"]);
    expect(s.bySide[0]).toEqual({ key: "groom", invited: 1, rsvpYes: 1, attended: 1, gifted: 2, totals: { VND: 800000 } });
    expect(s.bySide[1]).toEqual({ key: "bride", invited: 1, rsvpYes: 1, attended: 0, gifted: 1, totals: { JPY: 30000 } });
    expect(s.bySide[2]).toEqual({ key: "both", invited: 1, rsvpYes: 0, attended: 0, gifted: 0, totals: {} });
  });

  it("groups by label with the empty key for ungrouped guests and leaves unlinked gifts out", () => {
    expect(s.byGroup.map((r) => r.key)).toEqual(["Bạn", "Họ hàng", ""]);
    expect(s.byGroup[0]).toMatchObject({ invited: 2, gifted: 1, totals: { VND: 600000 } });
    expect(s.byGroup[1]).toMatchObject({ invited: 0, rsvpYes: 0, gifted: 1, totals: { VND: 200000 } });
    expect(s.byGroup[2]).toMatchObject({ key: "", invited: 1, gifted: 1, totals: { JPY: 30000 } });
  });

  it("rejects an entry whose guest is unknown", () => {
    expect(() =>
      summarizeGifts({ guests: [], entries: [{ guestId: "x", side: "both", amount: 1, currency: "VND", status: "confirmed" }] }),
    ).toThrow();
  });
});
