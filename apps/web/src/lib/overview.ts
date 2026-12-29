import { MAIN_RECEPTION_KINDS, type RsvpSummaryRow } from "@app/module-wedding";
import { BUDGET_READ } from "@app/module-wedding/budget";
import { GIFTS_READ, GIFTS_WRITE } from "@app/module-wedding/gifts";
import { SCHEDULE_READ } from "@app/module-wedding/schedule";
import { daysBetween, todayIn } from "@app/shared/dates";

export type OverviewTile = "countdown" | "rsvp" | "gifts" | "budget" | "schedule";

// The page loads data per tile, so this list is also the list of reads that may run: a money tile that is not
// here must never have its read called, otherwise the amounts would reach the HTML of a viewer.
const TILE_ACTIONS: readonly (readonly [OverviewTile, string])[] = [
  ["countdown", "wedding.read"],
  ["rsvp", "rsvp.read"],
  ["gifts", GIFTS_READ],
  ["budget", BUDGET_READ],
  ["schedule", SCHEDULE_READ],
];

export function overviewTiles(can: (action: string) => boolean): OverviewTile[] {
  return TILE_ACTIONS.filter(([, action]) => can(action)).map(([tile]) => tile);
}

type Dated = { kind: string; startsAt: Date };

/** The next event the couple counts down to: the banquet when one is still ahead, else the first event still ahead. */
export function mainEvent<E extends Dated>(
  events: readonly E[],
  timeZone: string,
  now: Date,
): { event: E; daysLeft: number } | null {
  const today = todayIn(timeZone, now);
  const ahead = [...events]
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
    .map((event) => ({ event, daysLeft: daysBetween(today, todayIn(timeZone, event.startsAt)) }))
    .filter((e) => e.daysLeft >= 0);
  return ahead.find((e) => MAIN_RECEPTION_KINDS.has(e.event.kind)) ?? ahead[0] ?? null;
}

/** The one RSVP row the tile shows: the main event's, else the event with the most people coming. */
export function rsvpFocus(rows: readonly RsvpSummaryRow[], mainEventId: string | null): RsvpSummaryRow | null {
  const headcount = (r: RsvpSummaryRow) => r.adults + r.children;
  const main = mainEventId === null ? undefined : rows.find((r) => r.eventId === mainEventId);
  return main ?? rows.reduce<RsvpSummaryRow | null>((best, r) => (best && headcount(best) >= headcount(r) ? best : r), null);
}

/**
 * The sidebar's "N days left" line. A countdown is a wedding read, so neither the wedding nor its events are loaded
 * for a role without wedding.read.
 */
export async function sidebarCountdown(input: {
  can: (action: string) => boolean;
  hasWedding: () => Promise<boolean>;
  listEvents: () => Promise<readonly Dated[]>;
  timeZone: string;
  now: Date;
}): Promise<{ daysLeft: number } | null> {
  if (!input.can("wedding.read") || !(await input.hasWedding())) return null;
  const main = mainEvent(await input.listEvents(), input.timeZone, input.now);
  return main ? { daysLeft: main.daysLeft } : null;
}

export function upcomingItems<I extends { startsAt: Date }>(items: readonly I[], now: Date, n = 3): I[] {
  return items.filter((i) => i.startsAt >= now).slice(0, n);
}

export type AttentionItem = { key: "review" | "pending"; n: number; href: "/gifts/review" | "/rsvp" };

/**
 * null means the tile is not allowed for the role (its data was never read), so it yields no item; 0 yields none either.
 * The review link goes to /gifts/review, which needs gifts.write: a role that may only read gifts must not get a link
 * that ends in a forbidden page. Nor one to a queue the workspace's plan does not let anyone work through.
 */
export function attentionItems(
  input: { reviewCount: number | null; pending: number | null },
  can: (action: string) => boolean,
  opts: { giftRecords: boolean },
): AttentionItem[] {
  const items: AttentionItem[] = [];
  if (can(GIFTS_WRITE) && opts.giftRecords && input.reviewCount !== null && input.reviewCount > 0) items.push({ key: "review", n: input.reviewCount, href: "/gifts/review" });
  if (input.pending !== null && input.pending > 0) items.push({ key: "pending", n: input.pending, href: "/rsvp" });
  return items;
}
