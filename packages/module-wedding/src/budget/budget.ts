import { and, asc, eq, schema } from "@app/db";
import {
  ConflictError,
  NotFoundError,
  ValidationError,
  actorOf,
  assertCan,
  audit,
  isUniqueViolation,
  type TenantContext,
} from "@app/core";
import { isIsoDate, type IsoDate } from "@app/shared/dates";
import { GUEST_SIDES, type GuestSide } from "../guests.js";
import { isUuid, text, throwIfAny, type Issue } from "../input.js";
import { requireWedding } from "../weddings.js";
import { DEFAULT_BUDGET_CATEGORIES } from "./defaults.js";
import { BUDGET_READ, BUDGET_WRITE } from "./permissions.js";
import { computeBudgetTotals, type BudgetTotals } from "./totals.js";

export type BudgetCategory = typeof schema.budgetCategories.$inferSelect;
export type BudgetItem = typeof schema.budgetItems.$inferSelect;

export type BudgetItemInput = {
  categoryId: string;
  title: string;
  vendor?: string | null;
  estimateAmount: number;
  actualAmount: number | null;
  paidAmount: number;
  dueDate: IsoDate | null;
  payerSide: GuestSide;
  notes?: string | null;
  sort?: number;
};

const bc = schema.budgetCategories;
const bi = schema.budgetItems;
const MAX_SORT = 10000;
const MAX_AMOUNT = 1e12;

// undefined stays undefined: an insert then takes the column default (0) and an update keeps the stored value.
const sortOf = (issues: Issue[], v: number | undefined): number | undefined => {
  if (v !== undefined && (!Number.isInteger(v) || v < 0 || v > MAX_SORT)) issues.push({ path: "sort", message: "invalid" });
  return v;
};

const amount = (issues: Issue[], path: string, v: unknown): number => {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > MAX_AMOUNT) {
    issues.push({ path, message: "invalid" });
    return 0;
  }
  return v;
};

export async function getBudget(ctx: TenantContext): Promise<{
  currency: "VND" | "JPY";
  categories: (BudgetCategory & { items: BudgetItem[] })[];
  totals: BudgetTotals;
}> {
  assertCan(ctx, BUDGET_READ);
  // One transaction so categories and items come from the same snapshot.
  return ctx.db.transaction(async (tx) => {
    const wedding = await requireWedding(tx, ctx.tenantId);
    const categories = await tx
      .select()
      .from(bc)
      .where(eq(bc.tenantId, ctx.tenantId))
      .orderBy(asc(bc.sort), asc(bc.name));
    const items = await tx
      .select()
      .from(bi)
      .where(eq(bi.tenantId, ctx.tenantId))
      .orderBy(asc(bi.sort), asc(bi.createdAt), asc(bi.id));
    return {
      currency: wedding.currency as "VND" | "JPY",
      categories: categories.map((c) => ({ ...c, items: items.filter((i) => i.categoryId === c.id) })),
      totals: computeBudgetTotals(items),
    };
  });
}

export async function upsertBudgetCategory(
  ctx: TenantContext,
  input: { id?: string; name: string; sort?: number },
): Promise<BudgetCategory> {
  assertCan(ctx, BUDGET_WRITE);
  if (input.id !== undefined && !isUuid(input.id)) throw new NotFoundError("budget_category");
  try {
    return await ctx.db.transaction(async (tx) => {
      const wedding = await requireWedding(tx, ctx.tenantId);
      const issues: Issue[] = [];
      const name = text(issues, "name", input.name, 100, { required: true });
      const sort = sortOf(issues, input.sort);
      if (name !== null) {
        const clash = await tx
          .select({ id: bc.id })
          .from(bc)
          .where(and(eq(bc.tenantId, ctx.tenantId), eq(bc.name, name)));
        if (clash.some((r) => r.id !== input.id)) issues.push({ path: "name", message: "taken" });
      }
      throwIfAny(issues);

      let row: BudgetCategory | undefined;
      if (input.id === undefined) {
        [row] = await tx
          .insert(bc)
          .values({ tenantId: ctx.tenantId, weddingId: wedding.id, name: name!, sort })
          .returning();
      } else {
        [row] = await tx
          .update(bc)
          .set({ name: name!, sort })
          .where(and(eq(bc.tenantId, ctx.tenantId), eq(bc.id, input.id)))
          .returning();
        if (!row) throw new NotFoundError("budget_category");
      }
      await audit(tx, actorOf(ctx), {
        action: input.id === undefined ? "budget.category.create" : "budget.category.update",
        targetType: "budget_category",
        targetId: row!.id,
      });
      return row!;
    });
  } catch (e) {
    // A concurrent writer can win the race past the pre-check above.
    if (isUniqueViolation(e)) throw new ValidationError([{ path: "name", message: "taken" }]);
    throw e;
  }
}

export async function deleteBudgetCategory(ctx: TenantContext, id: string): Promise<void> {
  assertCan(ctx, BUDGET_WRITE);
  if (!isUuid(id)) throw new NotFoundError("budget_category");
  await ctx.db.transaction(async (tx) => {
    const [cat] = await tx
      .select({ id: bc.id })
      .from(bc)
      .where(and(eq(bc.tenantId, ctx.tenantId), eq(bc.id, id)))
      .limit(1)
      // Serializes with a concurrent item upsert (which share-locks this row), so the emptiness check below holds.
      .for("update");
    if (!cat) throw new NotFoundError("budget_category");
    const used = await tx
      .select({ id: bi.id })
      .from(bi)
      .where(and(eq(bi.tenantId, ctx.tenantId), eq(bi.categoryId, id)))
      .limit(1);
    if (used.length > 0) throw new ValidationError([{ path: "category", message: "not_empty" }]);
    await tx.delete(bc).where(and(eq(bc.tenantId, ctx.tenantId), eq(bc.id, id)));
    await audit(tx, actorOf(ctx), { action: "budget.category.delete", targetType: "budget_category", targetId: id });
  });
}

export async function upsertBudgetItem(ctx: TenantContext, input: BudgetItemInput & { id?: string }): Promise<BudgetItem> {
  assertCan(ctx, BUDGET_WRITE);
  if (input.id !== undefined && !isUuid(input.id)) throw new NotFoundError("budget_item");
  return ctx.db.transaction(async (tx) => {
    await requireWedding(tx, ctx.tenantId);
    const issues: Issue[] = [];
    const title = text(issues, "title", input.title, 200, { required: true });
    const vendor = text(issues, "vendor", input.vendor, 200);
    const notes = text(issues, "notes", input.notes, 2000);
    const estimateAmount = amount(issues, "estimateAmount", input.estimateAmount);
    const actualAmount = input.actualAmount === null ? null : amount(issues, "actualAmount", input.actualAmount);
    const paidAmount = amount(issues, "paidAmount", input.paidAmount);
    const dueDate = input.dueDate ?? null;
    if (dueDate !== null && !(typeof dueDate === "string" && isIsoDate(dueDate))) {
      issues.push({ path: "dueDate", message: "invalid" });
    }
    if (!(GUEST_SIDES as readonly string[]).includes(input.payerSide)) issues.push({ path: "payerSide", message: "invalid" });
    const sort = sortOf(issues, input.sort);
    const found = isUuid(input.categoryId)
      ? await tx
          .select({ id: bc.id })
          .from(bc)
          .where(and(eq(bc.tenantId, ctx.tenantId), eq(bc.id, input.categoryId)))
          .limit(1)
          // Blocks a concurrent category delete until this item is written, so it sees not_empty, not an FK error.
          .for("share")
      : [];
    if (found.length === 0) issues.push({ path: "categoryId", message: "invalid" });
    throwIfAny(issues);

    const values = {
      categoryId: input.categoryId,
      title: title!,
      vendor,
      estimateAmount,
      actualAmount,
      paidAmount,
      dueDate,
      payerSide: input.payerSide,
      notes,
      sort,
    };
    let row: BudgetItem | undefined;
    if (input.id === undefined) {
      [row] = await tx
        .insert(bi)
        .values({ ...values, tenantId: ctx.tenantId })
        .returning();
    } else {
      [row] = await tx
        .update(bi)
        .set(values)
        .where(and(eq(bi.tenantId, ctx.tenantId), eq(bi.id, input.id)))
        .returning();
      if (!row) throw new NotFoundError("budget_item");
    }
    await audit(tx, actorOf(ctx), {
      action: input.id === undefined ? "budget.item.create" : "budget.item.update",
      targetType: "budget_item",
      targetId: row!.id,
    });
    return row!;
  });
}

export async function deleteBudgetItem(ctx: TenantContext, id: string): Promise<void> {
  assertCan(ctx, BUDGET_WRITE);
  if (!isUuid(id)) throw new NotFoundError("budget_item");
  await ctx.db.transaction(async (tx) => {
    const [row] = await tx
      .delete(bi)
      .where(and(eq(bi.tenantId, ctx.tenantId), eq(bi.id, id)))
      .returning({ id: bi.id });
    if (!row) throw new NotFoundError("budget_item");
    await audit(tx, actorOf(ctx), { action: "budget.item.delete", targetType: "budget_item", targetId: id });
  });
}

/** Only for a tenant with no categories yet; names follow the wedding's default locale. */
export async function seedDefaultCategories(ctx: TenantContext): Promise<BudgetCategory[]> {
  assertCan(ctx, BUDGET_WRITE);
  return ctx.db.transaction(async (tx) => {
    const wedding = await requireWedding(tx, ctx.tenantId);
    const existing = await tx.select({ id: bc.id }).from(bc).where(eq(bc.tenantId, ctx.tenantId)).limit(1);
    if (existing.length > 0) throw new ConflictError("budget_not_empty");
    const names = DEFAULT_BUDGET_CATEGORIES[wedding.defaultLocale === "ja" ? "ja" : "vi"];
    const rows = await tx
      .insert(bc)
      .values(names.map((name, sort) => ({ tenantId: ctx.tenantId, weddingId: wedding.id, name, sort })))
      .returning();
    await audit(tx, actorOf(ctx), { action: "budget.category.seed", targetType: "wedding", targetId: wedding.id });
    return rows.sort((a, b) => a.sort - b.sort);
  });
}
