import { describe, expect, it } from "vitest";
import { computeBudgetTotals, itemOutstanding } from "./totals.js";
import type { BudgetItem } from "./budget.js";

const item = (o: Partial<BudgetItem>): BudgetItem => ({
  id: "i",
  tenantId: "t",
  categoryId: "c1",
  title: "x",
  vendor: null,
  estimateAmount: 0,
  actualAmount: null,
  paidAmount: 0,
  dueDate: null,
  payerSide: "both",
  notes: null,
  sort: 0,
  createdAt: new Date(0),
  updatedAt: new Date(0),
  ...o,
});

describe("itemOutstanding", () => {
  it("uses the estimate when the actual is unknown, the actual when known, and never goes negative", () => {
    expect(itemOutstanding(item({ estimateAmount: 100, actualAmount: null, paidAmount: 30 }))).toBe(70);
    expect(itemOutstanding(item({ estimateAmount: 100, actualAmount: 150, paidAmount: 30 }))).toBe(120);
    expect(itemOutstanding(item({ estimateAmount: 100, actualAmount: 0, paidAmount: 0 }))).toBe(0);
    expect(itemOutstanding(item({ estimateAmount: 100, actualAmount: 50, paidAmount: 80 }))).toBe(0);
  });
});

describe("computeBudgetTotals", () => {
  it("committed uses actual when known, else estimate", () => {
    const totals = computeBudgetTotals([
      item({ categoryId: "c1", estimateAmount: 100, actualAmount: null, paidAmount: 0, payerSide: "groom" }),
      item({ categoryId: "c2", estimateAmount: 200, actualAmount: 250, paidAmount: 100, payerSide: "bride" }),
      item({ categoryId: "c3", estimateAmount: 50, actualAmount: 0, paidAmount: 0, payerSide: "both" }),
    ]);
    expect(totals.total).toEqual({ estimate: 350, actual: 250, paid: 100, outstanding: 250 });
    expect(totals.bySide.bride).toEqual({ estimate: 200, actual: 250, paid: 100, outstanding: 150 });
    expect(totals.bySide.groom).toEqual({ estimate: 100, actual: 0, paid: 0, outstanding: 100 });
    expect(totals.bySide.both).toEqual({ estimate: 50, actual: 0, paid: 0, outstanding: 0 });
    expect(totals.byCategory.c2!.over).toBe(true);
    expect(totals.byCategory.c1!.over).toBe(false);
    expect(totals.byCategory.c3!.over).toBe(false);
  });

  it("overpaying never yields negative outstanding", () => {
    const totals = computeBudgetTotals([item({ estimateAmount: 10, actualAmount: 10, paidAmount: 30 })]);
    expect(totals.total.outstanding).toBe(0);
  });

  it("empty -> all zeros", () => {
    const zero = { estimate: 0, actual: 0, paid: 0, outstanding: 0 };
    expect(computeBudgetTotals([])).toEqual({
      total: zero,
      byCategory: {},
      bySide: { groom: zero, bride: zero, both: zero },
    });
  });
});
