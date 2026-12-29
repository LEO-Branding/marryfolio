import { policy, type Action } from "@app/app-config";
import { describe, expect, it } from "vitest";
import { attentionItems, mainEvent, overviewTiles, rsvpFocus, sidebarCountdown, upcomingItems } from "./overview";

const ev = (kind: string, iso: string) => ({ kind, startsAt: new Date(iso) });
const NOW = new Date("2026-12-01T00:00:00Z");

describe("mainEvent", () => {
  it("vn picks the tiệc cưới over an earlier future ăn hỏi", () => {
    const events = [ev("vn_an_hoi", "2027-05-01T03:00:00Z"), ev("vn_tiec_cuoi", "2027-05-22T04:00:00Z")];
    const m = mainEvent(events, "Asia/Ho_Chi_Minh", NOW);
    expect(m?.event.kind).toBe("vn_tiec_cuoi");
    expect(m?.daysLeft).toBe(172);
  });

  it("jp picks the 披露宴", () => {
    const events = [ev("jp_kyoshiki", "2027-04-17T02:00:00Z"), ev("jp_hiroen", "2027-04-17T03:00:00Z")];
    expect(mainEvent(events, "Asia/Tokyo", NOW)?.event.kind).toBe("jp_hiroen");
  });

  it("falls back to the first future event when none is a main reception", () => {
    const events = [ev("other", "2027-01-01T03:00:00Z"), ev("jp_nijikai", "2027-02-01T03:00:00Z")];
    expect(mainEvent(events, "Asia/Tokyo", NOW)?.event.kind).toBe("other");
  });

  it("skips past events and returns null when all are past or none exist", () => {
    expect(mainEvent([ev("vn_tiec_cuoi", "2026-11-01T03:00:00Z")], "UTC", NOW)).toBeNull();
    expect(mainEvent([], "UTC", NOW)).toBeNull();
  });

  it("counts days on the tenant's calendar, not UTC's", () => {
    // 20:00Z on the 1st is already the 2nd in Tokyo.
    const e = [ev("jp_hiroen", "2026-12-01T20:00:00Z")];
    const tokyoNextMorning = new Date("2026-12-01T16:00:00Z");
    expect(mainEvent(e, "Asia/Tokyo", tokyoNextMorning)?.daysLeft).toBe(0);
    const tokyoEvening = new Date("2026-12-01T10:00:00Z");
    expect(mainEvent(e, "Asia/Tokyo", tokyoEvening)?.daysLeft).toBe(1);
    expect(mainEvent(e, "UTC", tokyoEvening)?.daysLeft).toBe(0);
  });

  it("chooses by time, not by the order the events are listed in", () => {
    const early = ev("other", "2027-01-01T03:00:00Z");
    const late = ev("jp_nijikai", "2027-03-01T03:00:00Z");
    expect(mainEvent([late, early], "UTC", NOW)?.event).toBe(early);
    const a = ev("vn_tiec_cuoi", "2027-06-01T03:00:00Z");
    const b = ev("vn_tiec_cuoi", "2027-05-01T03:00:00Z");
    expect(mainEvent([a, b], "UTC", NOW)?.event).toBe(b);
  });

  it("keeps an event that started earlier today", () => {
    const m = mainEvent([ev("vn_tiec_cuoi", "2026-12-01T00:30:00Z")], "UTC", new Date("2026-12-01T09:00:00Z"));
    expect(m?.daysLeft).toBe(0);
  });
});

describe("upcomingItems", () => {
  const item = (iso: string) => ({ startsAt: new Date(iso) });
  it("keeps items at or after now, in order, capped at n", () => {
    const items = [
      item("2026-11-30T00:00:00Z"),
      item("2026-12-01T00:00:00Z"),
      item("2026-12-02T00:00:00Z"),
      item("2026-12-03T00:00:00Z"),
      item("2026-12-04T00:00:00Z"),
    ];
    expect(upcomingItems(items, NOW).map((i) => i.startsAt.toISOString().slice(0, 10))).toEqual([
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
    ]);
    expect(upcomingItems(items, NOW, 1)).toHaveLength(1);
    expect(upcomingItems([item("2020-01-01T00:00:00Z")], NOW)).toEqual([]);
  });
});

describe("rsvpFocus", () => {
  const row = (eventId: string, adults: number, children: number) => ({
    eventId,
    attending: 0,
    declined: 0,
    pending: 0,
    adults,
    children,
  });
  const rows = [row("a", 10, 2), row("b", 30, 5), row("c", 20, 0)];
  it("picks the main event's row", () => {
    expect(rsvpFocus(rows, "c")?.eventId).toBe("c");
  });
  it("falls back to the largest headcount without a main event or its row", () => {
    expect(rsvpFocus(rows, null)?.eventId).toBe("b");
    expect(rsvpFocus(rows, "zzz")?.eventId).toBe("b");
  });
  it("is null without rows", () => {
    expect(rsvpFocus([], "a")).toBeNull();
  });
});

describe("overviewTiles", () => {
  const tiles = (role: "admin" | "member" | "viewer") => overviewTiles((a) => policy.can(role, a as Action));
  it("gives a viewer no money tile", () => {
    expect(tiles("viewer")).toEqual(["countdown", "rsvp", "schedule"]);
  });
  it("gives admin and member all five", () => {
    for (const r of ["admin", "member"] as const) {
      expect([...tiles(r)].sort()).toEqual(["budget", "countdown", "gifts", "rsvp", "schedule"]);
    }
  });
});

describe("attentionItems", () => {
  const canAs = (role: "admin" | "member" | "viewer") => (a: string) => policy.can(role, a as Action);
  const readOnly = (a: string) => a === "gifts.read" || a === "rsvp.read";
  const records = { giftRecords: true };

  it("lists review then pending", () => {
    expect(attentionItems({ reviewCount: 3, pending: 12 }, canAs("admin"), records)).toEqual([
      { key: "review", n: 3, href: "/gifts/review" },
      { key: "pending", n: 12, href: "/rsvp" },
    ]);
  });
  it("gives member the review link and viewer none (real policy)", () => {
    expect(attentionItems({ reviewCount: 2, pending: 0 }, canAs("member"), records)).toEqual([{ key: "review", n: 2, href: "/gifts/review" }]);
    expect(attentionItems({ reviewCount: 2, pending: 0 }, canAs("viewer"), records)).toEqual([]);
  });
  it("has no review item for a viewer (null = tile not allowed)", () => {
    expect(attentionItems({ reviewCount: null, pending: 4 }, canAs("viewer"), records)).toEqual([{ key: "pending", n: 4, href: "/rsvp" }]);
  });
  it("hides the review link from a role that can read gifts but not write them", () => {
    expect(attentionItems({ reviewCount: 5, pending: 1 }, readOnly, records)).toEqual([{ key: "pending", n: 1, href: "/rsvp" }]);
  });
  it("has no review link where the workspace cannot record gifts", () => {
    expect(attentionItems({ reviewCount: 2, pending: null }, () => true, { giftRecords: false })).toEqual([]);
  });
  it("drops zero and null counts", () => {
    expect(attentionItems({ reviewCount: 0, pending: 0 }, canAs("admin"), records)).toEqual([]);
    expect(attentionItems({ reviewCount: null, pending: null }, canAs("admin"), records)).toEqual([]);
  });
});

describe("sidebarCountdown", () => {
  const events = [ev("vn_tiec_cuoi", "2027-05-22T04:00:00Z")];
  const run = (role: "admin" | "member" | "viewer" | "none", hasWedding = true) => {
    const calls = { wedding: 0, events: 0 };
    const result = sidebarCountdown({
      can: role === "none" ? () => false : (a) => policy.can(role, a as Action),
      hasWedding: async () => {
        calls.wedding++;
        return hasWedding;
      },
      listEvents: async () => {
        calls.events++;
        return events;
      },
      timeZone: "Asia/Ho_Chi_Minh",
      now: NOW,
    });
    return { result, calls };
  };

  it("counts down for every shipped role", async () => {
    for (const role of ["admin", "member", "viewer"] as const) {
      expect(await run(role).result, role).toEqual({ daysLeft: 172 });
    }
  });
  it("reads nothing for a role without wedding.read", async () => {
    const { result, calls } = run("none");
    expect(await result).toBeNull();
    expect(calls).toEqual({ wedding: 0, events: 0 });
  });
  it("skips the events when there is no wedding yet", async () => {
    const { result, calls } = run("admin", false);
    expect(await result).toBeNull();
    expect(calls).toEqual({ wedding: 1, events: 0 });
  });
  it("is null when every event is past", async () => {
    const r = await sidebarCountdown({
      can: () => true,
      hasWedding: async () => true,
      listEvents: async () => [ev("vn_tiec_cuoi", "2026-01-01T00:00:00Z")],
      timeZone: "UTC",
      now: NOW,
    });
    expect(r).toBeNull();
  });
});
