import { GUEST_SIDES, type GuestSide } from "../guests.js";
import type { BudgetItem } from "./budget.js";

export type Money3 = { estimate: number; actual: number; paid: number; outstanding: number };
export type BudgetTotals = {
  total: Money3;
  byCategory: Record<string, Money3 & { over: boolean }>;
  bySide: Record<GuestSide, Money3>;
};

const zero = (): Money3 => ({ estimate: 0, actual: 0, paid: 0, outstanding: 0 });

/** An unknown actual (null) falls back to the estimate; a recorded 0 is a real zero. Never negative, so an overpaid item cannot offset another item's debt. */
export function itemOutstanding(i: BudgetItem): number {
  return Math.max((i.actualAmount ?? i.estimateAmount) - i.paidAmount, 0);
}

function add(m: Money3, i: BudgetItem): void {
  m.estimate += i.estimateAmount;
  m.actual += i.actualAmount ?? 0;
  m.paid += i.paidAmount;
  m.outstanding += itemOutstanding(i);
}

/** `both` stays its own bucket: splitting shared costs 50/50 would be an assumption the couple did not make. */
export function computeBudgetTotals(items: BudgetItem[]): BudgetTotals {
  const total = zero();
  const byCategory: Record<string, Money3 & { over: boolean }> = {};
  const bySide = Object.fromEntries(GUEST_SIDES.map((s) => [s, zero()])) as Record<GuestSide, Money3>;
  for (const i of items) {
    add(total, i);
    add((byCategory[i.categoryId] ??= { ...zero(), over: false }), i);
    add(bySide[i.payerSide as GuestSide], i);
  }
  for (const c of Object.values(byCategory)) c.over = c.actual > c.estimate;
  return { total, byCategory, bySide };
}
