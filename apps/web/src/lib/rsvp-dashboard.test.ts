import { describe, expect, it } from "vitest";
import { buildRsvpDashboard, type GuestWithAnswers } from "./rsvp-dashboard";

const ev = (id: string, rsvpEnabled = true) => ({ id, title: `T-${id}`, kind: "vn_an_hoi", rsvpEnabled }) as never;
const row = (eventId: string, attending: number, declined: number, pending: number, adults: number, children: number) => ({
  eventId,
  attending,
  declined,
  pending,
  adults,
  children,
});
const guest = (id: string, eventIds: string[], answeredEventIds: string[], revokedAt: Date | null = null): GuestWithAnswers => ({
  id,
  displayName: `G-${id}`,
  eventIds,
  answeredEventIds,
  revokedAt,
});

describe("buildRsvpDashboard", () => {
  const events = [ev("a"), ev("b"), ev("c", false)];
  const summary = [row("a", 2, 1, 1, 5, 2), row("b", 0, 0, 0, 0, 0), row("c", 0, 0, 3, 0, 0)];

  it("builds one card per RSVP-enabled event with headcount = adults + children", () => {
    const { cards } = buildRsvpDashboard(events, summary, []);
    expect(cards).toEqual([
      { eventId: "a", title: "T-a", attending: 2, declined: 1, pending: 1, headcount: 7 },
      { eventId: "b", title: "T-b", attending: 0, declined: 0, pending: 0, headcount: 0 },
    ]);
  });

  it("an enabled event missing from the summary gets a zero card", () => {
    const { cards } = buildRsvpDashboard([ev("a")], [], []);
    expect(cards).toEqual([{ eventId: "a", title: "T-a", attending: 0, declined: 0, pending: 0, headcount: 0 }]);
  });

  it("lists a guest with an unanswered invited event, with those event ids only", () => {
    const { pending } = buildRsvpDashboard(events, summary, [guest("1", ["a", "b"], ["b"]), guest("2", ["a", "c"], [])]);
    expect(pending).toEqual([
      { guestId: "1", name: "G-1", eventIds: ["a"] },
      { guestId: "2", name: "G-2", eventIds: ["a"] },
    ]);
  });

  it("omits a guest who answered every invited event, one invited only to disabled events, and revoked guests", () => {
    const { pending } = buildRsvpDashboard(events, summary, [
      guest("1", ["a", "b"], ["a", "b"]),
      guest("2", ["c"], []),
      guest("3", ["a"], [], new Date("2027-01-01T00:00:00Z")),
      guest("4", [], []),
    ]);
    expect(pending).toEqual([]);
  });
});
