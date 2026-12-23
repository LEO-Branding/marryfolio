import { describe, expect, it } from "vitest";
import { initials, ringGeometry, ringPercent, toneFor, toneForRuntime } from "./ui-logic";

describe("ringPercent", () => {
  it("rounds, clamps and maps NaN to 0", () => {
    expect([ringPercent(0.615), ringPercent(2), ringPercent(-1), ringPercent(Number.NaN)]).toEqual([62, 100, 0, 0]);
  });
});

describe("ringGeometry", () => {
  it("offsets the dash by the unfilled share of the circumference", () => {
    const g = ringGeometry(0.25, 10);
    expect(g.circumference).toBeCloseTo(62.83, 2);
    expect(g.dashOffset).toBeCloseTo(47.12, 2);
  });
  it("clamps above 1 to a full ring", () => {
    expect(ringGeometry(1.5, 10).dashOffset).toBe(0);
  });
  it("clamps below 0 to an empty ring", () => {
    expect(ringGeometry(-1, 10).dashOffset).toBeCloseTo(62.83, 2);
  });
  it("treats NaN as empty", () => {
    expect(ringGeometry(Number.NaN, 10).dashOffset).toBeCloseTo(62.83, 2);
  });
});

describe("toneFor", () => {
  it("maps rsvp statuses", () => {
    expect(toneFor("rsvp", "attending")).toBe("success");
    expect(toneFor("rsvp", "declined")).toBe("destructive");
    expect(toneFor("rsvp", "pending")).toBe("warning");
  });
  it("maps gift statuses", () => {
    expect(toneFor("gift", "confirmed")).toBe("success");
    expect(toneFor("gift", "needs_review")).toBe("warning");
    expect(toneFor("gift", "ignored")).toBe("muted");
  });
  it("maps transfer note match kinds", () => {
    expect(toneFor("match", "code")).toBe("success");
    expect(toneFor("match", "suggested")).toBe("info");
    expect(toneFor("match", "ambiguous")).toBe("warning");
    expect(toneFor("match", "unknown_code")).toBe("destructive");
    expect(toneFor("match", "none")).toBe("muted");
  });
  it("knows the revoked guest link as a muted rsvp status", () => {
    expect(toneFor("rsvp", "revoked")).toBe("muted");
  });
  it("rejects a misspelt or cross-kind status at compile time", () => {
    // @ts-expect-error "attendng" is not an rsvp status
    toneFor("rsvp", "attendng");
    // @ts-expect-error "attending" is an rsvp status, not a gift one
    toneFor("gift", "attending");
  });
});

describe("toneForRuntime", () => {
  it("agrees with toneFor for known statuses", () => {
    expect(toneForRuntime("rsvp", "attending")).toBe("success");
    expect(toneForRuntime("match", "unknown_code")).toBe("destructive");
  });
  it("falls back to muted for unknown statuses", () => {
    expect(toneForRuntime("rsvp", "???")).toBe("muted");
    expect(toneForRuntime("gift", "attending")).toBe("muted");
    expect(toneForRuntime("rsvp", "toString")).toBe("muted");
  });
});

describe("initials", () => {
  it("takes the first and last word for a multi-word name", () => {
    expect(initials("Nguyễn Thị Hoa")).toBe("NH");
  });
  it("takes up to two characters of a single word", () => {
    expect(initials("Hana")).toBe("HA");
  });
  it("keeps a CJK character whole", () => {
    expect(initials("佐藤 花")).toBe("佐花");
  });
  it("is empty for a blank name", () => {
    expect(initials("   ")).toBe("");
  });
});
