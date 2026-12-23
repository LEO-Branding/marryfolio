import { eq, schema } from "@app/db";
import { assertCan, type TenantContext } from "@app/core";
import type { GuestSide } from "../guests.js";
import { guestRsvpStatuses } from "../rsvp.js";
import { GIFTS_READ } from "./permissions.js";

export type Totals = Record<string, number>;

export type SummaryInput = {
  guests: {
    id: string;
    side: GuestSide;
    groupLabel: string | null;
    revoked: boolean;
    rsvpYes: boolean;
    attended: boolean;
  }[];
  entries: { guestId: string | null; side: GuestSide; amount: number; currency: string; status: string }[];
};

export type SummaryRow = {
  key: string;
  invited: number;
  rsvpYes: number;
  attended: number;
  gifted: number;
  totals: Totals;
};

export type GiftSummary = {
  overall: SummaryRow;
  bySide: SummaryRow[];
  byGroup: SummaryRow[];
  unknownGiver: Totals;
  reviewCount: number;
};

const SIDE_ORDER: GuestSide[] = ["groom", "bride", "both"];

const emptyRow = (key: string): SummaryRow => ({ key, invited: 0, rsvpYes: 0, attended: 0, gifted: 0, totals: {} });

function addTotal(t: Totals, currency: string, amount: number): void {
  t[currency] = (t[currency] ?? 0) + amount;
}

/** Totals sum confirmed entries only: a transfer waiting for review is not money the couple can count yet. */
export function summarizeGifts(input: SummaryInput): GiftSummary {
  const byId = new Map(input.guests.map((g) => [g.id, g]));
  const confirmed = input.entries.filter((e) => e.status === "confirmed");
  const giftedIds = new Set<string>();
  const unknownGiver: Totals = {};
  const overall = emptyRow("");
  const sides = new Map(SIDE_ORDER.map((s) => [s as string, emptyRow(s)]));
  const groups = new Map<string, SummaryRow>();
  const groupRow = (key: string) => {
    let r = groups.get(key);
    if (!r) groups.set(key, (r = emptyRow(key)));
    return r;
  };

  for (const g of input.guests) {
    const rows = [overall, sides.get(g.side)!, groupRow(g.groupLabel ?? "")];
    for (const r of rows) {
      if (g.revoked) continue;
      r.invited++;
      if (g.rsvpYes) r.rsvpYes++;
      if (g.attended) r.attended++;
    }
  }

  for (const e of confirmed) {
    addTotal(overall.totals, e.currency, e.amount);
    if (e.guestId === null) {
      // Not in any side row: otherwise one side looks like one guest gave it, and the page shows it again as unknown.
      addTotal(unknownGiver, e.currency, e.amount);
      continue;
    }
    const g = byId.get(e.guestId);
    if (!g) throw new Error(`gift entry references unknown guest ${e.guestId}`);
    addTotal(sides.get(g.side)!.totals, e.currency, e.amount);
    addTotal(groupRow(g.groupLabel ?? "").totals, e.currency, e.amount);
    if (!giftedIds.has(g.id)) {
      giftedIds.add(g.id);
      overall.gifted++;
      sides.get(g.side)!.gifted++;
      groupRow(g.groupLabel ?? "").gifted++;
    }
  }

  const byGroup = [...groups.values()].sort((a, b) =>
    a.key === "" ? 1 : b.key === "" ? -1 : a.key.localeCompare(b.key),
  );
  return {
    overall,
    bySide: SIDE_ORDER.map((s) => sides.get(s)!),
    byGroup,
    unknownGiver,
    reviewCount: input.entries.filter((e) => e.status === "needs_review").length,
  };
}

export async function giftSummary(ctx: TenantContext): Promise<GiftSummary> {
  assertCan(ctx, GIFTS_READ);
  const g = schema.guests;
  const ge = schema.giftEntries;
  const gev = schema.guestEvents;
  const [guestRows, statuses, attendedRows, entryRows] = await Promise.all([
    ctx.db
      .select({ id: g.id, side: g.side, groupLabel: g.groupLabel, revokedAt: g.revokedAt })
      .from(g)
      .where(eq(g.tenantId, ctx.tenantId)),
    guestRsvpStatuses(ctx),
    ctx.db
      .select({ guestId: gev.guestId, attendedAt: gev.attendedAt })
      .from(gev)
      .where(eq(gev.tenantId, ctx.tenantId)),
    ctx.db
      .select({ guestId: ge.guestId, side: ge.side, amount: ge.amount, currency: ge.currency, status: ge.status })
      .from(ge)
      .where(eq(ge.tenantId, ctx.tenantId)),
  ]);
  const attended = new Set(attendedRows.filter((r) => r.attendedAt !== null).map((r) => r.guestId));
  return summarizeGifts({
    guests: guestRows.map((r) => ({
      id: r.id,
      side: r.side as GuestSide,
      groupLabel: r.groupLabel,
      revoked: r.revokedAt !== null,
      rsvpYes: statuses.get(r.id) === "attending",
      attended: attended.has(r.id),
    })),
    entries: entryRows.map((r) => ({ ...r, side: r.side as GuestSide })),
  });
}
