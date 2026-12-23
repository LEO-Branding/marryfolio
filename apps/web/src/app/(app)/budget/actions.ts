"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ConflictError, ValidationError } from "@app/core";
import { isIsoDate, type IsoDate } from "@app/shared/dates";
import { GUEST_SIDES } from "@app/module-wedding";
import {
  deleteBudgetCategory,
  deleteBudgetItem,
  seedDefaultCategories,
  upsertBudgetCategory,
  upsertBudgetItem,
} from "@app/module-wedding/budget";
import { runAction, type ActionState, type RunOptions } from "@/lib/action";
import { appLocale } from "@/lib/app-locale";
import { assertDemoRoom } from "@/lib/demo-rows";
import { translatorFor } from "@/lib/i18n";
import { parseMoneyInput } from "@/lib/money-input";
import { budgetValidationState } from "./errors";

// Every action authorizes inside the module call (assertCan); a page hiding a form is not enforcement.

async function ui() {
  const locale = await appLocale();
  const t = translatorFor(locale, "budget");
  const opts: RunOptions = { onValidationError: (err) => budgetValidationState(err, locale) };
  return { t, opts };
}

const revalidate = () => revalidatePath("/budget");

const ID = z.object({ id: z.uuid() });

export async function saveCategoryAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { t, opts } = await ui();
  return runAction(
    z.object({ id: z.union([z.literal(""), z.uuid()]).optional(), name: z.string() }),
    formData,
    async ({ id, name }, ctx) => {
      if (!id) await assertDemoRoom(ctx, "budgetCategories");
      await upsertBudgetCategory(ctx, { ...(id ? { id } : {}), name });
      revalidate();
      return t("saved");
    },
    { ...opts, demo: "open" },
  );
}

export async function deleteCategoryAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { t, opts } = await ui();
  return runAction(
    ID,
    formData,
    async ({ id }, ctx) => {
      await deleteBudgetCategory(ctx, id);
      revalidate();
      return t("deleted");
    },
    opts,
  );
}

export async function seedCategoriesAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { t, opts } = await ui();
  // runAction turns a ConflictError into the generic message, so the expected "already has categories" case is
  // flagged here and answered with its own text.
  let notEmpty = false;
  const state = await runAction(
    z.object({}),
    formData,
    async (_input, ctx) => {
      try {
        await seedDefaultCategories(ctx);
      } catch (err) {
        if (!(err instanceof ConflictError)) throw err;
        notEmpty = true;
        return;
      }
      revalidate();
      return t("seeded");
    },
    opts,
  );
  return notEmpty ? { ok: false, error: t("errors.seed_not_empty") } : state;
}

export async function saveItemAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { t, opts } = await ui();
  const schema = z.object({
    id: z.union([z.literal(""), z.uuid()]).optional(),
    categoryId: z.string(),
    title: z.string(),
    vendor: z.string().optional(),
    estimateAmount: z.string().optional(),
    actualAmount: z.string().optional(),
    paidAmount: z.string().optional(),
    dueDate: z.string().optional(),
    payerSide: z.enum(GUEST_SIDES, { error: t("errors.invalid") }),
    notes: z.string().optional(),
  });
  return runAction(
    schema,
    formData,
    async ({ id, estimateAmount, actualAmount, paidAmount, dueDate, ...input }, ctx) => {
      // Blank means "not entered": estimate and paid default to 0, an unknown actual stays null.
      const read = (raw?: string): number | "blank" | "bad" =>
        raw === undefined || raw.trim() === "" ? "blank" : (parseMoneyInput(raw) ?? "bad");
      const estimate = read(estimateAmount);
      const actual = read(actualAmount);
      const paid = read(paidAmount);
      const due = dueDate ? dueDate : null;
      const issues = [
        ...(estimate === "bad" ? [{ path: "estimateAmount", message: "invalid" }] : []),
        ...(actual === "bad" ? [{ path: "actualAmount", message: "invalid" }] : []),
        ...(paid === "bad" ? [{ path: "paidAmount", message: "invalid" }] : []),
        ...(due !== null && !isIsoDate(due) ? [{ path: "dueDate", message: "invalid" }] : []),
      ];
      if (issues.length > 0) throw new ValidationError(issues);
      const whole = <B extends number | null>(v: number | "blank" | "bad", blank: B): number | B =>
        typeof v === "number" ? v : blank;
      if (!id) await assertDemoRoom(ctx, "budgetItems");
      await upsertBudgetItem(ctx, {
        ...input,
        ...(id ? { id } : {}),
        estimateAmount: whole(estimate, 0),
        actualAmount: whole(actual, null),
        paidAmount: whole(paid, 0),
        dueDate: due as IsoDate | null,
      });
      revalidate();
      return t("saved");
    },
    { ...opts, demo: "open" },
  );
}

export async function deleteItemAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { t, opts } = await ui();
  return runAction(
    ID,
    formData,
    async ({ id }, ctx) => {
      await deleteBudgetItem(ctx, id);
      revalidate();
      return t("deleted");
    },
    opts,
  );
}
