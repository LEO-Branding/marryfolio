import type { RsvpSummaryRow, WeddingEvent } from "@app/module-wedding";

export type GuestWithAnswers = {
  id: string;
  displayName: string;
  revokedAt: Date | null;
  eventIds: string[];
  answeredEventIds: string[];
};

export type RsvpCard = {
  eventId: string;
  title: string;
  attending: number;
  declined: number;
  pending: number;
  headcount: number;
};

export type PendingGuest = { guestId: string; name: string; eventIds: string[] };

/**
 * Only RSVP-enabled events count: guests cannot answer the others, so they would stay pending forever.
 * A revoked guest can no longer answer and is not chased. `label` lets the page pass the localized event name.
 */
export function buildRsvpDashboard(
  events: Pick<WeddingEvent, "id" | "title" | "kind" | "rsvpEnabled">[],
  summary: RsvpSummaryRow[],
  guests: GuestWithAnswers[],
  label: (e: Pick<WeddingEvent, "title" | "kind">) => string = (e) => e.title.trim() || e.kind,
): { cards: RsvpCard[]; pending: PendingGuest[] } {
  const enabled = events.filter((e) => e.rsvpEnabled);
  const byEvent = new Map(summary.map((s) => [s.eventId, s]));
  const cards = enabled.map((e) => {
    const s = byEvent.get(e.id);
    return {
      eventId: e.id,
      title: label(e),
      attending: s?.attending ?? 0,
      declined: s?.declined ?? 0,
      pending: s?.pending ?? 0,
      headcount: (s?.adults ?? 0) + (s?.children ?? 0),
    };
  });
  const open = new Set(enabled.map((e) => e.id));
  const pending: PendingGuest[] = [];
  for (const g of guests) {
    if (g.revokedAt !== null) continue;
    const answered = new Set(g.answeredEventIds);
    const eventIds = g.eventIds.filter((id) => open.has(id) && !answered.has(id));
    if (eventIds.length > 0) pending.push({ guestId: g.id, name: g.displayName, eventIds });
  }
  return { cards, pending };
}
