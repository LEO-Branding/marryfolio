import { and, asc, eq, ne, schema, sql } from "@app/db";
import type { ExportDef, TenantContext } from "@app/core";
import type { Locale } from "@app/shared/locale";
import { guestRsvpStatuses } from "../rsvp.js";
import { GIFTS_READ } from "./permissions.js";

// Cell text in the requester's locale, like the headers (same pattern as the guest exports).
const SIDE_LABELS: Record<Locale, Record<string, string>> = {
  vi: { groom: "Nhà trai", bride: "Nhà gái", both: "Cả hai" },
  ja: { groom: "新郎側", bride: "新婦側", both: "両家" },
};
const METHOD_LABELS: Record<Locale, Record<string, string>> = {
  vi: { cash: "Tiền mặt", transfer: "Chuyển khoản", other: "Khác" },
  ja: { cash: "現金", transfer: "振込", other: "その他" },
};
const STATUS_LABELS: Record<Locale, Record<string, string>> = {
  vi: { confirmed: "Đã xác nhận", needs_review: "Cần kiểm tra" },
  ja: { confirmed: "確認済み", needs_review: "要確認" },
};
const SOURCE_LABELS: Record<Locale, Record<string, string>> = {
  vi: { manual: "Nhập tay", import: "Sao kê" },
  ja: { manual: "手入力", import: "明細取込" },
};
const RSVP_LABELS: Record<Locale, Record<"attending" | "declined" | "pending", string>> = {
  vi: { attending: "Tham dự", declined: "Từ chối", pending: "Chưa trả lời" },
  ja: { attending: "出席", declined: "欠席", pending: "未回答" },
};
const ATTENDED: Record<Locale, string> = { vi: "Có", ja: "来場" };

const ge = schema.giftEntries;
const g = schema.guests;

async function giftAllRows(ctx: TenantContext, opts?: { limit?: number; locale?: Locale }) {
  const query = ctx.db
    .select({
      e: ge,
      guestName: g.displayName,
      guestCode: g.inviteCode,
      guestGroup: g.groupLabel,
    })
    .from(ge)
    .leftJoin(g, and(eq(g.tenantId, ge.tenantId), eq(g.id, ge.guestId)))
    .where(and(eq(ge.tenantId, ctx.tenantId), ne(ge.status, "ignored")))
    .orderBy(sql`${ge.receivedOn} asc nulls last`, asc(ge.createdAt), asc(ge.id));
  const locale = opts?.locale ?? "vi";
  const rows = await (opts?.limit === undefined ? query : query.limit(opts.limit));
  return rows.map((r) => ({
    // A Date, not the ISO string, so csv and xlsx format it like every other export.
    receivedOn: r.e.receivedOn ? new Date(`${r.e.receivedOn}T12:00:00Z`) : "",
    guestCode: r.guestCode ?? "",
    guestName: r.guestName ?? "",
    side: SIDE_LABELS[locale][r.e.side] ?? r.e.side,
    group: r.guestGroup ?? "",
    amount: r.e.amount,
    currency: r.e.currency,
    method: METHOD_LABELS[locale][r.e.method] ?? r.e.method,
    status: STATUS_LABELS[locale][r.e.status] ?? r.e.status,
    source: SOURCE_LABELS[locale][r.e.source] ?? r.e.source,
    payerName: r.e.payerName ?? "",
    bankNote: r.e.bankNote ?? "",
    note: r.e.note ?? "",
  }));
}

/** One row per guest and currency of confirmed money; a guest with none gets one row with an empty amount. */
async function giftLedgerRows(ctx: TenantContext, opts?: { limit?: number; locale?: Locale }) {
  const locale = opts?.locale ?? "vi";
  const [guests, statuses, attendedRows, sums] = await Promise.all([
    ctx.db
      .select({ id: g.id, code: g.inviteCode, name: g.displayName, side: g.side, group: g.groupLabel })
      .from(g)
      .where(eq(g.tenantId, ctx.tenantId))
      .orderBy(asc(g.groupLabel), asc(g.displayName), asc(g.id)),
    guestRsvpStatuses(ctx),
    ctx.db
      .select({ guestId: schema.guestEvents.guestId, attendedAt: schema.guestEvents.attendedAt })
      .from(schema.guestEvents)
      .where(eq(schema.guestEvents.tenantId, ctx.tenantId)),
    ctx.db
      .select({
        guestId: ge.guestId,
        currency: ge.currency,
        amount: sql<number>`sum(${ge.amount})::double precision`,
        giftCount: sql<number>`count(*)::int`,
      })
      .from(ge)
      .where(and(eq(ge.tenantId, ctx.tenantId), eq(ge.status, "confirmed")))
      .groupBy(ge.guestId, ge.currency)
      .orderBy(asc(ge.currency)),
  ]);
  const attended = new Set(attendedRows.filter((r) => r.attendedAt !== null).map((r) => r.guestId));
  const byGuest = new Map<string, typeof sums>();
  for (const s of sums) if (s.guestId) byGuest.set(s.guestId, [...(byGuest.get(s.guestId) ?? []), s]);
  const out: Record<string, unknown>[] = [];
  for (const x of guests) {
    const base = {
      code: x.code ?? "",
      name: x.name,
      side: SIDE_LABELS[locale][x.side] ?? x.side,
      group: x.group ?? "",
      rsvp: RSVP_LABELS[locale][statuses.get(x.id) ?? "pending"],
      attended: attended.has(x.id) ? ATTENDED[locale] : "",
    };
    const gifts = byGuest.get(x.id) ?? [];
    if (gifts.length === 0) out.push({ ...base, giftCount: 0, amount: null, currency: "" });
    for (const s of gifts) out.push({ ...base, giftCount: s.giftCount, amount: s.amount, currency: s.currency });
  }
  return opts?.limit === undefined ? out : out.slice(0, opts.limit);
}

export const giftExports: ExportDef<typeof GIFTS_READ>[] = [
  {
    id: "gifts.all",
    label: { vi: "Quà mừng", ja: "ご祝儀" },
    action: GIFTS_READ,
    columns: [
      { key: "receivedOn", header: { vi: "Ngày", ja: "受取日" }, kind: "date" },
      { key: "guestCode", header: { vi: "Mã khách", ja: "招待コード" } },
      { key: "guestName", header: { vi: "Khách", ja: "ゲスト" } },
      { key: "side", header: { vi: "Nhà", ja: "両家の別" } },
      { key: "group", header: { vi: "Nhóm", ja: "グループ" } },
      { key: "amount", header: { vi: "Số tiền", ja: "金額" }, kind: "number" },
      { key: "currency", header: { vi: "Tiền tệ", ja: "通貨" } },
      { key: "method", header: { vi: "Hình thức", ja: "方法" } },
      { key: "status", header: { vi: "Trạng thái", ja: "状態" } },
      { key: "source", header: { vi: "Nguồn", ja: "取込元" } },
      { key: "payerName", header: { vi: "Người chuyển", ja: "振込人" } },
      { key: "bankNote", header: { vi: "Nội dung chuyển khoản", ja: "振込内容" } },
      { key: "note", header: { vi: "Ghi chú", ja: "メモ" } },
    ],
    rows: giftAllRows,
  },
  {
    id: "gifts.ledger",
    label: { vi: "Sổ mừng và đáp lễ", ja: "ご祝儀・お返し台帳" },
    action: GIFTS_READ,
    columns: [
      { key: "code", header: { vi: "Mã khách", ja: "招待コード" } },
      { key: "name", header: { vi: "Khách", ja: "ゲスト" } },
      { key: "side", header: { vi: "Nhà", ja: "両家の別" } },
      { key: "group", header: { vi: "Nhóm", ja: "グループ" } },
      { key: "rsvp", header: { vi: "Trả lời", ja: "出欠" } },
      { key: "attended", header: { vi: "Có mặt", ja: "来場" } },
      { key: "giftCount", header: { vi: "Số lần mừng", ja: "件数" }, kind: "number" },
      { key: "amount", header: { vi: "Số tiền", ja: "金額" }, kind: "number" },
      { key: "currency", header: { vi: "Tiền tệ", ja: "通貨" } },
    ],
    rows: giftLedgerRows,
  },
];
