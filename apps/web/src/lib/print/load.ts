import type { TenantContext } from "@app/core";
import { guestRsvpStatuses } from "@app/module-wedding";
import { loadPrintSource, type PrintSource } from "@app/module-wedding/print";
import { filterGuests, type GuestFilter } from "@/lib/guest-filter";

/**
 * The print source with the `/guests` filters applied (one guest by id ignores the filters), plus every group
 * label of the unfiltered list so the page's group picker still offers the other groups.
 */
export async function loadFilteredPrintSource(
  ctx: TenantContext,
  opts: { guestId: string | null; filter: GuestFilter },
): Promise<{ source: PrintSource; groups: string[] }> {
  const source = await loadPrintSource(ctx, opts.guestId === null ? {} : { guestId: opts.guestId });
  if (source.kind !== "ok") return { source, groups: [] };
  const groups = [...new Set(source.guests.flatMap((g) => (g.groupLabel ? [g.groupLabel] : [])))].sort();
  if (opts.guestId !== null) return { source, groups };
  const statuses = opts.filter.status ? await guestRsvpStatuses(ctx) : new Map();
  return { source: { ...source, guests: filterGuests(source.guests, statuses, opts.filter) }, groups };
}
