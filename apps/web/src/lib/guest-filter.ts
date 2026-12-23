import type { GuestRsvpStatus } from "@app/module-wedding";

export const STATUS_FILTERS = ["pending", "attending", "declined"] as const;

export type GuestFilter = { side?: string; group?: string; status?: string; q?: string };

type Filterable = { id: string; displayName: string; inviteCode: string | null; side: string; groupLabel: string | null };

/**
 * Keeps the guests matching every given criterion (`q` is a substring of the name or invite code); an empty or unknown value is no criterion. A guest
 * with no answer yet counts as `pending`.
 */
export function filterGuests<T extends Filterable>(
  guests: T[],
  statuses: ReadonlyMap<string, GuestRsvpStatus>,
  f: GuestFilter,
): T[] {
  const status = (STATUS_FILTERS as readonly string[]).includes(f.status ?? "") ? f.status : undefined;
  const q = (f.q ?? "").trim().toLowerCase();
  return guests.filter(
    (g) =>
      (!q || g.displayName.toLowerCase().includes(q) || (g.inviteCode ?? "").toLowerCase().includes(q)) &&
      (!f.side || g.side === f.side) &&
      (!f.group || g.groupLabel === f.group) &&
      (!status || (statuses.get(g.id) ?? "pending") === status),
  );
}
