import { and, eq, schema } from "@app/db";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@app/core";
import { addMember, closeTestDb, testDb } from "@app/core/test";
import { afterAll, describe, expect, it } from "vitest";
import { weddingCtx } from "../test-support.js";
import {
  deleteBudgetCategory,
  deleteBudgetItem,
  getBudget,
  seedDefaultCategories,
  upsertBudgetCategory,
  upsertBudgetItem,
} from "./budget.js";
import { DEFAULT_BUDGET_CATEGORIES } from "./defaults.js";

const db = testDb();
afterAll(closeTestDb);

async function issuesOf(p: Promise<unknown>): Promise<{ path: string; message: string }[]> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ValidationError) return e.issues;
    throw e;
  }
  throw new Error("expected a ValidationError");
}

const base = (categoryId: string) => ({
  categoryId,
  title: "Tiệc",
  estimateAmount: 1000,
  actualAmount: null,
  paidAmount: 0,
  dueDate: null,
  payerSide: "both" as const,
});

describe("budget", () => {
  it("creates, updates, lists, totals, deletes and audits", async () => {
    const { admin } = await weddingCtx(db);
    const late = await upsertBudgetCategory(admin, { name: "  Zeta  ", sort: 2 });
    const cat = await upsertBudgetCategory(admin, { name: "Alpha", sort: 1 });
    expect(late.name).toBe("Zeta");
    const renamed = await upsertBudgetCategory(admin, { id: cat.id, name: "Alpha 2", sort: 1 });
    expect(renamed.id).toBe(cat.id);

    const item = await upsertBudgetItem(admin, {
      ...base(cat.id),
      vendor: " NCC ",
      actualAmount: 1200,
      paidAmount: 500,
      dueDate: "2027-04-01",
      payerSide: "groom",
    });
    expect(item.vendor).toBe("NCC");
    const upd = await upsertBudgetItem(admin, { ...base(cat.id), id: item.id, title: "Tiệc 2", estimateAmount: 900 });
    expect(upd.id).toBe(item.id);
    expect(upd.actualAmount).toBeNull();

    const b = await getBudget(admin);
    expect(b.currency).toBe("VND");
    expect(b.categories.map((c) => c.name)).toEqual(["Alpha 2", "Zeta"]);
    expect(b.categories[0]!.items.map((i) => i.id)).toEqual([item.id]);
    expect(b.totals.total.estimate).toBe(900);

    await deleteBudgetItem(admin, item.id);
    await expect(deleteBudgetItem(admin, item.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(deleteBudgetItem(admin, "nope")).rejects.toBeInstanceOf(NotFoundError);
    await deleteBudgetCategory(admin, late.id);
    await expect(deleteBudgetCategory(admin, late.id)).rejects.toBeInstanceOf(NotFoundError);

    const rows = await admin.db
      .select({ action: schema.auditEvents.action, targetType: schema.auditEvents.targetType })
      .from(schema.auditEvents)
      .where(and(eq(schema.auditEvents.tenantId, admin.tenantId)));
    const mine = rows
      .filter((r) => r.action.startsWith("budget."))
      .map((r) => `${r.action}:${r.targetType}`)
      .sort();
    expect(mine).toEqual([
      "budget.category.create:budget_category",
      "budget.category.create:budget_category",
      "budget.category.delete:budget_category",
      "budget.category.update:budget_category",
      "budget.item.create:budget_item",
      "budget.item.delete:budget_item",
      "budget.item.update:budget_item",
    ]);
  });

  it("an update without sort keeps the stored sort", async () => {
    const { admin } = await weddingCtx(db, "jp");
    const seeded = await seedDefaultCategories(admin);
    const target = seeded[4]!;
    const renamed = await upsertBudgetCategory(admin, { id: target.id, name: "Renamed" });
    expect(renamed.sort).toBe(4);
    const item = await upsertBudgetItem(admin, { ...base(target.id), sort: 7 });
    const upd = await upsertBudgetItem(admin, { ...base(target.id), id: item.id, title: "Again" });
    expect(upd.sort).toBe(7);
    expect((await upsertBudgetCategory(admin, { name: "New" })).sort).toBe(0);
  });

  it("duplicate category name -> taken", async () => {
    const { admin } = await weddingCtx(db);
    await upsertBudgetCategory(admin, { name: "A" });
    expect(await issuesOf(upsertBudgetCategory(admin, { name: "A" }))).toContainEqual({ path: "name", message: "taken" });
    const b = await upsertBudgetCategory(admin, { name: "B" });
    expect(await issuesOf(upsertBudgetCategory(admin, { id: b.id, name: "A" }))).toContainEqual({
      path: "name",
      message: "taken",
    });
    expect(await issuesOf(upsertBudgetCategory(admin, { name: " " }))).toContainEqual({ path: "name", message: "required" });
  });

  it("deleting a non-empty category -> not_empty and it remains", async () => {
    const { admin } = await weddingCtx(db);
    const cat = await upsertBudgetCategory(admin, { name: "A" });
    await upsertBudgetItem(admin, base(cat.id));
    expect(await issuesOf(deleteBudgetCategory(admin, cat.id))).toContainEqual({ path: "category", message: "not_empty" });
    expect((await getBudget(admin)).categories.map((c) => c.id)).toEqual([cat.id]);
  });

  it("seeds ja defaults for a jp wedding and refuses a second time", async () => {
    const { admin, wedding } = await weddingCtx(db, "jp");
    expect(wedding.defaultLocale).toBe("ja");
    const seeded = await seedDefaultCategories(admin);
    expect(seeded.map((c) => c.name)).toEqual([...DEFAULT_BUDGET_CATEGORIES.ja]);
    expect(seeded[0]!.name).toBe("挙式");
    expect(seeded.map((c) => c.sort)).toEqual(seeded.map((_, i) => i));
    expect((await getBudget(admin)).currency).toBe("JPY");
    await expect(seedDefaultCategories(admin)).rejects.toBeInstanceOf(ConflictError);
    const audits = await admin.db
      .select({ id: schema.auditEvents.id })
      .from(schema.auditEvents)
      .where(and(eq(schema.auditEvents.tenantId, admin.tenantId), eq(schema.auditEvents.action, "budget.category.seed")));
    expect(audits).toHaveLength(1);
  });

  it("viewer is forbidden", async () => {
    const { admin } = await weddingCtx(db);
    const viewer = await addMember(admin, "viewer");
    await expect(getBudget(viewer)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(upsertBudgetCategory(viewer, { name: "x" })).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("rejects bad amounts, dates, sides and foreign categories", async () => {
    const { admin } = await weddingCtx(db);
    const other = await weddingCtx(db);
    const cat = await upsertBudgetCategory(admin, { name: "A" });
    const foreign = await upsertBudgetCategory(other.admin, { name: "A" });
    expect(await issuesOf(upsertBudgetItem(admin, { ...base(cat.id), estimateAmount: 1.5 }))).toContainEqual({
      path: "estimateAmount",
      message: "invalid",
    });
    expect(await issuesOf(upsertBudgetItem(admin, { ...base(cat.id), paidAmount: -1 }))).toContainEqual({
      path: "paidAmount",
      message: "invalid",
    });
    const bad = await issuesOf(
      upsertBudgetItem(admin, {
        ...base(foreign.id),
        title: " ",
        actualAmount: 1e12 + 1,
        dueDate: "2027-13-40",
        payerSide: "x" as never,
      }),
    );
    expect(bad).toEqual(
      expect.arrayContaining([
        { path: "title", message: "required" },
        { path: "actualAmount", message: "invalid" },
        { path: "dueDate", message: "invalid" },
        { path: "payerSide", message: "invalid" },
        { path: "categoryId", message: "invalid" },
      ]),
    );
    expect((await getBudget(admin)).categories[0]!.items).toEqual([]);
  });
});
