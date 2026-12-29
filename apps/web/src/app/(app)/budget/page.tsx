import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getWedding, GUEST_SIDES } from "@app/module-wedding";
import { BUDGET_READ, BUDGET_WRITE, getBudget, itemOutstanding, type BudgetItem, type Money3 } from "@app/module-wedding/budget";
import { formatMoney } from "@app/shared/format";
import { Forbidden } from "@/components/forbidden";
import { appLocale } from "@/lib/app-locale";
import { getContext } from "@/lib/context";
import { xlsxLink } from "@/lib/export-links";
import { formatDate } from "@/lib/format";
import {
  BudgetItemForm,
  CategoryForm,
  DeleteCategoryForm,
  DeleteItemForm,
  SeedCategoriesForm,
  type BudgetItemValues,
} from "./budget-forms";

const ZERO: Money3 = { estimate: 0, actual: 0, paid: 0, outstanding: 0 };
const CARDS = ["estimate", "actual", "paid", "outstanding"] as const;

const toValues = (i: BudgetItem): BudgetItemValues => ({
  id: i.id,
  categoryId: i.categoryId,
  title: i.title,
  vendor: i.vendor ?? "",
  estimateAmount: String(i.estimateAmount),
  actualAmount: i.actualAmount === null ? "" : String(i.actualAmount),
  paidAmount: String(i.paidAmount),
  dueDate: i.dueDate ?? "",
  payerSide: i.payerSide,
  notes: i.notes ?? "",
});

export default async function BudgetPage() {
  const ctx = await getContext();
  // Money is not for viewers: the check is on BUDGET_READ, not on the nav entry.
  if (!ctx.policy.can(ctx.role, BUDGET_READ)) return <Forbidden />;
  const wedding = await getWedding(ctx);
  if (!wedding) redirect("/wedding/setup");
  const locale = await appLocale();
  const t = await getTranslations({ locale, namespace: "budget" });
  const tc = await getTranslations({ locale, namespace: "common" });
  const xlsx = await xlsxLink(ctx, "budget.all");
  const canWrite = ctx.policy.can(ctx.role, BUDGET_WRITE);
  const { currency, categories, totals } = await getBudget(ctx);
  const money = (n: number) => formatMoney(n, currency);
  const options = categories.map((c) => ({ id: c.id, name: c.name }));

  return (
    <div className="flex min-w-0 max-w-4xl flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold">{t("title")}</h1>
        <p className="text-sm text-zinc-500">{t("intro", { currency })}</p>
      </div>

      <div className="flex flex-wrap gap-3">
        <a href="/api/exports/budget.all?format=csv" className="rounded border px-3 py-2 text-sm">
          {t("exportCsv")}
        </a>
        {xlsx &&
          (xlsx.pro ? (
            <Link href={xlsx.href} className="rounded border px-3 py-2 text-sm">
              {tc("excelPro")}
            </Link>
          ) : (
            <a href={xlsx.href} className="rounded border px-3 py-2 text-sm">
              {t("exportXlsx")}
            </a>
          ))}
      </div>

      <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-3">
        {CARDS.map((k) => (
          <div key={k} className="flex flex-col gap-1 rounded border border-zinc-200 p-3 dark:border-zinc-800">
            <dt className="text-xs text-zinc-500">{t(`cards.${k}`)}</dt>
            <dd className="break-words font-semibold tabular-nums">{money(totals.total[k])}</dd>
          </div>
        ))}
      </dl>

      <section className="flex min-w-0 flex-col gap-2">
        <h2 className="font-medium">{t("bySide")}</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-zinc-200 text-left text-zinc-500 dark:border-zinc-800">
                <th className="py-1 pr-3 font-normal" />
                {CARDS.map((k) => (
                  <th key={k} className="px-3 py-1 text-right font-normal">
                    {t(`cards.${k}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {GUEST_SIDES.map((s) => (
                <tr key={s} className="border-b border-zinc-100 dark:border-zinc-900">
                  <th className="py-1 pr-3 text-left font-normal">{t(`sides.${s}`)}</th>
                  {CARDS.map((k) => (
                    <td key={k} className="px-3 py-1 text-right tabular-nums">
                      {money(totals.bySide[s][k])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {categories.length === 0 && (
        <section className="flex flex-col gap-3">
          <p className="text-sm text-zinc-500">{t("empty")}</p>
          {canWrite && <SeedCategoriesForm />}
        </section>
      )}

      {categories.map((c) => {
        // A category without items has no totals entry.
        const sum = totals.byCategory[c.id] ?? { ...ZERO, over: false };
        return (
          <section key={c.id} className="flex min-w-0 flex-col gap-3">
            <h2 className="flex flex-wrap items-baseline gap-x-3 border-b border-zinc-200 pb-1 font-medium dark:border-zinc-800">
              <span>{c.name}</span>
              <span className="text-sm font-normal tabular-nums text-zinc-500">
                {CARDS.map((k) => `${t(`cards.${k}`)} ${money(sum[k])}`).join(" · ")}
              </span>
              {sum.over && (
                <span className="rounded bg-red-100 px-2 text-sm font-semibold text-red-900">{t("over")}</span>
              )}
            </h2>
            {c.items.length === 0 ? (
              <p className="text-sm text-zinc-500">{t("noItems")}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-zinc-200 text-left text-zinc-500 dark:border-zinc-800">
                      <th className="py-1 pr-3 font-normal">{t("fields.title")}</th>
                      <th className="px-3 py-1 text-right font-normal">{t("fields.estimateAmount")}</th>
                      <th className="px-3 py-1 text-right font-normal">{t("fields.actualAmount")}</th>
                      <th className="px-3 py-1 text-right font-normal">{t("fields.paidAmount")}</th>
                      <th className="px-3 py-1 text-right font-normal">{t("cards.outstanding")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {c.items.map((i) => {
                      const overItem = i.actualAmount !== null && i.actualAmount > i.estimateAmount;
                      return (
                        <tr key={i.id} className="border-b border-zinc-100 align-top dark:border-zinc-900">
                          <td className="py-1 pr-3">
                            <div className="font-medium">{i.title}</div>
                            <div className="text-zinc-600 dark:text-zinc-400">
                              {[
                                i.vendor,
                                t(`sides.${i.payerSide}`),
                                i.dueDate ? t("dueOn", { date: formatDate(i.dueDate, ctx.timezone) }) : null,
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </div>
                            {i.notes && <div className="whitespace-pre-line text-zinc-600 dark:text-zinc-400">{i.notes}</div>}
                            {canWrite && (
                              <details className="mt-1">
                                <summary className="cursor-pointer text-zinc-500">{t("edit")}</summary>
                                <div className="mt-2 flex flex-col gap-3">
                                  <BudgetItemForm categories={options} item={toValues(i)} sides={GUEST_SIDES} />
                                  <DeleteItemForm id={i.id} />
                                </div>
                              </details>
                            )}
                          </td>
                          <td className="px-3 py-1 text-right tabular-nums">{money(i.estimateAmount)}</td>
                          <td className="px-3 py-1 text-right tabular-nums">
                            {i.actualAmount === null ? "–" : money(i.actualAmount)}
                            {overItem && <div className="text-xs font-semibold text-destructive">{t("over")}</div>}
                          </td>
                          <td className="px-3 py-1 text-right tabular-nums">{money(i.paidAmount)}</td>
                          <td className="px-3 py-1 text-right tabular-nums">
                            {money(itemOutstanding(i))}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {canWrite && (
              <details>
                <summary className="cursor-pointer text-sm text-zinc-500">{t("addItem")}</summary>
                <div className="mt-2">
                  <BudgetItemForm categories={options} categoryId={c.id} sides={GUEST_SIDES} />
                </div>
              </details>
            )}
            {canWrite && (
              <details>
                <summary className="cursor-pointer text-sm text-zinc-500">
                  {t("edit")} · {t("categoryName")}
                </summary>
                <div className="mt-2 flex flex-col gap-3">
                  <CategoryForm category={{ id: c.id, name: c.name }} />
                  <DeleteCategoryForm id={c.id} />
                </div>
              </details>
            )}
          </section>
        );
      })}

      {canWrite && (
        <section className="flex flex-col gap-3 rounded border border-zinc-200 p-4 dark:border-zinc-800">
          <h2 className="font-medium">{t("addCategory")}</h2>
          <CategoryForm />
        </section>
      )}
    </div>
  );
}
