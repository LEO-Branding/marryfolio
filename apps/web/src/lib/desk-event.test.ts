import { describe, expect, it } from "vitest";
import { deskEvent } from "./desk-event";

const TZ = "Asia/Tokyo";
const ev = (kind: string, iso: string) => ({ kind, startsAt: new Date(iso) });

const jp = [
  ev("other", "2026-11-08T03:00:00Z"),
  ev("jp_kyoshiki", "2027-04-17T02:00:00Z"),
  ev("jp_hiroen", "2027-04-17T03:00:00Z"),
  ev("jp_nijikai", "2027-04-17T09:30:00Z"),
];

describe("deskEvent", () => {
  it("opens on the 披露宴 before the wedding day, not the 二次会 that comes last", () => {
    expect(deskEvent(jp, TZ, new Date("2026-12-01T00:00:00Z"))?.kind).toBe("jp_hiroen");
  });

  it("opens on the 披露宴 on the wedding day, not the ceremony that starts first", () => {
    expect(deskEvent(jp, TZ, new Date("2027-04-17T01:00:00Z"))?.kind).toBe("jp_hiroen");
  });

  it("opens on today's only event when none of today's is the banquet", () => {
    expect(deskEvent(jp, TZ, new Date("2026-11-08T05:00:00Z"))?.kind).toBe("other");
  });

  it("keeps the Vietnamese tiệc cưới, and falls back to the last event without a banquet", () => {
    const vn = [ev("vn_an_hoi", "2026-12-05T02:00:00Z"), ev("vn_tiec_cuoi", "2026-12-20T11:30:00Z")];
    expect(deskEvent(vn, "Asia/Ho_Chi_Minh", new Date("2026-12-01T00:00:00Z"))?.kind).toBe("vn_tiec_cuoi");
    const none = [ev("other", "2026-12-05T02:00:00Z"), ev("vn_thanh_hon", "2026-12-19T03:30:00Z")];
    expect(deskEvent(none, "Asia/Ho_Chi_Minh", new Date("2026-12-01T00:00:00Z"))?.kind).toBe("vn_thanh_hon");
  });
});
