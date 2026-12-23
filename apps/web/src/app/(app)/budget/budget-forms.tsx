"use client";
import { useTranslations } from "next-intl";
import { Result } from "@/components/action-result";
import type { ActionState } from "@/lib/action";
import { useActionForm } from "@/lib/use-action-form";
import {
  deleteCategoryAction,
  deleteItemAction,
  saveCategoryAction,
  saveItemAction,
  seedCategoriesAction,
} from "./actions";

const input = "w-full min-w-0 rounded border p-2";
const button = "rounded border px-3 py-2 text-sm disabled:opacity-50";
const dangerButton = `${button} border-destructive text-destructive`;

export type CategoryOption = { id: string; name: string };

export type BudgetItemValues = {
  id: string;
  categoryId: string;
  title: string;
  vendor: string;
  estimateAmount: string;
  actualAmount: string;
  paidAmount: string;
  dueDate: string;
  payerSide: string;
  notes: string;
};

const errorsOf = (state: ActionState): Record<string, string> => (state && !state.ok ? (state.fieldErrors ?? {}) : {});

function FieldError({ errors, name }: { errors: Record<string, string>; name: string }) {
  return errors[name] ? (
    <span role="alert" className="text-xs text-destructive">
      {errors[name]}
    </span>
  ) : null;
}

export function SeedCategoriesForm() {
  const t = useTranslations("budget");
  const [state, formProps, pending] = useActionForm(seedCategoriesAction);
  return (
    <form {...formProps} className="flex flex-col gap-2">
      <div>
        <button disabled={pending} className={button}>
          {t("seedDefaults")}
        </button>
      </div>
      <Result state={state} />
    </form>
  );
}

export function CategoryForm({ category }: { category?: CategoryOption }) {
  const t = useTranslations("budget");
  const [state, formProps, pending] = useActionForm(saveCategoryAction);
  const fe = errorsOf(state);
  return (
    <form {...formProps} className="flex flex-col gap-2">
      {category && <input type="hidden" name="id" value={category.id} />}
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex min-w-0 flex-col gap-1 text-sm">
          {t("categoryName")}
          <input name="name" required maxLength={100} defaultValue={category?.name} className={input} />
        </label>
        <button disabled={pending} className={button}>
          {pending ? t("saving") : t("save")}
        </button>
      </div>
      <FieldError errors={fe} name="name" />
      <Result state={state} />
    </form>
  );
}

export function DeleteCategoryForm({ id }: { id: string }) {
  const t = useTranslations("budget");
  const [state, formProps, pending] = useActionForm(deleteCategoryAction, { confirm: t("deleteConfirm") });
  return (
    <form {...formProps} className="flex flex-col gap-2">
      <input type="hidden" name="id" value={id} />
      <div>
        <button disabled={pending} className={dangerButton}>
          {t("delete")}
        </button>
      </div>
      <Result state={state} />
    </form>
  );
}

export function BudgetItemForm({
  categories,
  categoryId,
  item,
  sides,
}: {
  categories: CategoryOption[];
  categoryId?: string;
  item?: BudgetItemValues;
  sides: readonly string[];
}) {
  const t = useTranslations("budget");
  const [state, formProps, pending] = useActionForm(saveItemAction);
  const fe = errorsOf(state);
  return (
    <form {...formProps} className="flex max-w-xl flex-col gap-3">
      {item && <input type="hidden" name="id" value={item.id} />}
      <label className="flex min-w-0 flex-col gap-1 text-sm">
        {t("fields.categoryId")}
        <select name="categoryId" defaultValue={item?.categoryId ?? categoryId} className={input}>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <FieldError errors={fe} name="categoryId" />
      </label>
      <label className="flex min-w-0 flex-col gap-1 text-sm">
        {t("fields.title")}
        <input name="title" required maxLength={200} defaultValue={item?.title} className={input} />
        <FieldError errors={fe} name="title" />
      </label>
      <label className="flex min-w-0 flex-col gap-1 text-sm">
        {t("fields.vendor")}
        <input name="vendor" maxLength={200} defaultValue={item?.vendor} className={input} />
        <FieldError errors={fe} name="vendor" />
      </label>
      <p className="text-xs text-zinc-500">{t("amountHint")}</p>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-3">
        <label className="flex min-w-0 flex-col gap-1 text-sm">
          {t("fields.estimateAmount")}
          <input name="estimateAmount" inputMode="numeric" defaultValue={item?.estimateAmount} className={input} />
          <FieldError errors={fe} name="estimateAmount" />
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-sm">
          {t("fields.actualAmount")}
          <input name="actualAmount" inputMode="numeric" defaultValue={item?.actualAmount} className={input} />
          <FieldError errors={fe} name="actualAmount" />
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-sm">
          {t("fields.paidAmount")}
          <input name="paidAmount" inputMode="numeric" defaultValue={item?.paidAmount} className={input} />
          <FieldError errors={fe} name="paidAmount" />
        </label>
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-3">
        <label className="flex min-w-0 flex-col gap-1 text-sm">
          {t("fields.dueDate")}
          <input type="date" name="dueDate" defaultValue={item?.dueDate} className={input} />
          <FieldError errors={fe} name="dueDate" />
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-sm">
          {t("fields.payerSide")}
          <select name="payerSide" defaultValue={item?.payerSide ?? "both"} className={input}>
            {sides.map((s) => (
              <option key={s} value={s}>
                {t(`sides.${s}`)}
              </option>
            ))}
          </select>
          <FieldError errors={fe} name="payerSide" />
        </label>
      </div>
      <label className="flex min-w-0 flex-col gap-1 text-sm">
        {t("fields.notes")}
        <textarea name="notes" rows={2} maxLength={2000} defaultValue={item?.notes} className={input} />
        <FieldError errors={fe} name="notes" />
      </label>
      <div>
        <button disabled={pending} className={button}>
          {pending ? t("saving") : t("save")}
        </button>
      </div>
      <Result state={state} />
    </form>
  );
}

export function DeleteItemForm({ id }: { id: string }) {
  const t = useTranslations("budget");
  const [state, formProps, pending] = useActionForm(deleteItemAction, { confirm: t("deleteConfirm") });
  return (
    <form {...formProps} className="flex flex-col gap-2">
      <input type="hidden" name="id" value={id} />
      <div>
        <button disabled={pending} className={dangerButton}>
          {t("delete")}
        </button>
      </div>
      <Result state={state} />
    </form>
  );
}
