import { formatDateIn } from "@app/shared/format";
import { afterAll, describe, expect, it } from "vitest";
import { closeTestDb, testDb } from "@app/core/test";
import { weddingCtx } from "../test-support.js";
import { upsertBudgetCategory, upsertBudgetItem } from "./budget.js";
import { budgetExport } from "./export.js";

const db = testDb();
afterAll(closeTestDb);

describe("budget.all export", () => {
  it("rows are tenant-scoped, outstanding is computed and an unknown actual stays empty", async () => {
    const { admin } = await weddingCtx(db);
    const other = await weddingCtx(db);
    const cat = await upsertBudgetCategory(admin, { name: "Tiệc cưới" });
    const otherCat = await upsertBudgetCategory(other.admin, { name: "Của người khác" });
    await upsertBudgetItem(admin, {
      categoryId: cat.id,
      title: "Đặt cọc",
      vendor: "Nhà hàng A",
      estimateAmount: 10_000_000,
      actualAmount: 12_000_000,
      paidAmount: 5_000_000,
      dueDate: "2027-04-01",
      payerSide: "groom",
      sort: 0,
    });
    await upsertBudgetItem(admin, {
      categoryId: cat.id,
      title: "Hoa",
      estimateAmount: 3_000_000,
      actualAmount: null,
      paidAmount: 0,
      dueDate: null,
      payerSide: "both",
      sort: 1,
    });
    await upsertBudgetItem(other.admin, {
      categoryId: otherCat.id,
      title: "Foreign",
      estimateAmount: 1,
      actualAmount: null,
      paidAmount: 0,
      dueDate: null,
      payerSide: "both",
    });

    const rows = await budgetExport.rows(admin);
    expect(rows.map((r) => r.title)).toEqual(["Đặt cọc", "Hoa"]);
    expect(rows[0]).toMatchObject({
      category: "Tiệc cưới",
      vendor: "Nhà hàng A",
      payerSide: "Nhà trai",
      estimate: 10_000_000,
      actual: 12_000_000,
      paid: 5_000_000,
      outstanding: 7_000_000,
      currency: "VND",
    });
    // A real Date like the schedule export's, so CSV and XLSX format it (and XLSX stores a date cell, not text).
    const due = rows[0]!.dueDate;
    expect(due).toBeInstanceOf(Date);
    expect(formatDateIn(due as Date, admin.timezone)).toBe("01/04/2027");
    // Unknown actual: outstanding falls back to the estimate, the actual cell stays empty.
    expect(rows[1]).toMatchObject({ actual: null, outstanding: 3_000_000, dueDate: null, payerSide: "Chung" });
    expect(await budgetExport.rows(admin, { limit: 1 })).toHaveLength(1);
    // The requester's locale picks the cell language.
    const ja = await budgetExport.rows(admin, { locale: "ja" });
    expect(ja.map((r) => r.payerSide)).toEqual(["新郎側", "両家"]);
  });
});
