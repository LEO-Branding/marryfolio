import { eq, schema } from "@app/db";
import type { ExportDef, TenantContext } from "@app/core";
import { isLocale, type Locale } from "@app/shared/locale";
import { getBudget } from "./budget.js";
import { BUDGET_READ } from "./permissions.js";
import { itemOutstanding } from "./totals.js";

// Cell text in the requester's locale, like the guest and RSVP exports.
const SIDE_LABELS: Record<Locale, Record<string, string>> = {
  vi: { groom: "Nhà trai", bride: "Nhà gái", both: "Chung" },
  ja: { groom: "新郎側", bride: "新婦側", both: "両家" },
};

async function budgetExportRows(ctx: TenantContext, opts?: { limit?: number; locale?: Locale }) {
  const { currency, categories } = await getBudget(ctx);
  const locale = opts?.locale ?? (await weddingLocale(ctx));
  const rows = categories.flatMap((c) =>
    c.items.map((i) => ({
      category: c.name,
      title: i.title,
      vendor: i.vendor ?? "",
      payerSide: SIDE_LABELS[locale][i.payerSide] ?? i.payerSide,
      estimate: i.estimateAmount,
      actual: i.actualAmount,
      paid: i.paidAmount,
      outstanding: itemOutstanding(i),
      // Noon UTC keeps the calendar day in any tenant zone, so the core writers format it like a schedule date.
      dueDate: i.dueDate === null ? null : new Date(`${i.dueDate}T12:00:00Z`),
      notes: i.notes ?? "",
      currency,
    })),
  );
  return opts?.limit === undefined ? rows : rows.slice(0, opts.limit);
}

export const budgetExport: ExportDef<typeof BUDGET_READ> = {
  id: "budget.all",
  label: { vi: "Ngân sách", ja: "予算" },
  action: BUDGET_READ,
  columns: [
    { key: "category", header: { vi: "Hạng mục", ja: "項目" } },
    { key: "title", header: { vi: "Khoản chi", ja: "内容" } },
    { key: "vendor", header: { vi: "Nhà cung cấp", ja: "業者" } },
    { key: "payerSide", header: { vi: "Bên chi", ja: "負担" } },
    { key: "estimate", header: { vi: "Dự kiến", ja: "見積" }, kind: "number" },
    { key: "actual", header: { vi: "Thực tế", ja: "実費" }, kind: "number" },
    { key: "paid", header: { vi: "Đã trả", ja: "支払済" }, kind: "number" },
    { key: "outstanding", header: { vi: "Còn phải trả", ja: "未払" }, kind: "number" },
    { key: "dueDate", header: { vi: "Hạn trả", ja: "支払期日" }, kind: "date" },
    { key: "notes", header: { vi: "Ghi chú", ja: "備考" } },
    { key: "currency", header: { vi: "Tiền tệ", ja: "通貨" } },
  ],
  rows: budgetExportRows,
};

async function weddingLocale(ctx: TenantContext): Promise<Locale> {
  const [w] = await ctx.db
    .select({ defaultLocale: schema.weddings.defaultLocale })
    .from(schema.weddings)
    .where(eq(schema.weddings.tenantId, ctx.tenantId));
  return w && isLocale(w.defaultLocale) ? w.defaultLocale : "vi";
}
