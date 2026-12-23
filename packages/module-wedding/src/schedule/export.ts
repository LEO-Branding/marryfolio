import { and, eq, schema } from "@app/db";
import type { ExportDef, TenantContext } from "@app/core";
import { isLocale, type Locale } from "@app/shared/locale";
import { eventLabel } from "../events.js";
import { localParts } from "../event-format.js";
import { requireWedding, type Market } from "../weddings.js";
import { groupScheduleByDay } from "./days.js";
import { listScheduleItems } from "./items.js";
import { SCHEDULE_READ } from "./permissions.js";

// Cell text in the requester's locale, like the guest and RSVP exports.
const SIDE_LABELS: Record<Locale, Record<string, string>> = {
  vi: { groom: "Nhà trai", bride: "Nhà gái", both: "Chung" },
  ja: { groom: "新郎側", bride: "新婦側", both: "両家" },
};

const pad2 = (n: number) => String(n).padStart(2, "0");
const hhmm = (d: Date, timeZone: string) => {
  const p = localParts(d, timeZone);
  return `${pad2(p.hour)}:${pad2(p.minute)}`;
};

async function scheduleExportRows(ctx: TenantContext, opts?: { limit?: number; locale?: Locale }) {
  const wedding = await requireWedding(ctx.db, ctx.tenantId);
  const locale = opts?.locale ?? (isLocale(wedding.defaultLocale) ? wedding.defaultLocale : "vi");
  const items = await listScheduleItems(ctx);
  const ev = schema.weddingEvents;
  const events = await ctx.db
    .select({ id: ev.id, title: ev.title, kind: ev.kind })
    .from(ev)
    .where(and(eq(ev.tenantId, ctx.tenantId)));
  const eventById = new Map(events.map((e) => [e.id, e]));
  // Per-day calendar labels come from the same grouping the page uses, so the sheet and the screen agree.
  const days = groupScheduleByDay(items, { timeZone: ctx.timezone, market: wedding.market as Market, locale });
  const rows = days.flatMap((day) =>
    day.items.map((it) => {
      const event = it.eventId === null ? undefined : eventById.get(it.eventId);
      return {
        date: it.startsAt,
        start: hhmm(it.startsAt, ctx.timezone),
        end: it.endsAt === null ? "" : hhmm(it.endsAt, ctx.timezone),
        event: event ? eventLabel(event, locale) : "",
        title: it.title,
        place: it.place ?? "",
        owners: it.owners ?? "",
        side: SIDE_LABELS[locale][it.side] ?? it.side,
        calendar: day.lunarLabel ?? day.rokuyo ?? "",
        auspiciousNote: it.auspiciousNote ?? "",
        notes: it.notes ?? "",
      };
    }),
  );
  return opts?.limit === undefined ? rows : rows.slice(0, opts.limit);
}

export const scheduleExport: ExportDef<typeof SCHEDULE_READ> = {
  id: "schedule.all",
  label: { vi: "Lịch trình", ja: "スケジュール" },
  action: SCHEDULE_READ,
  columns: [
    { key: "date", header: { vi: "Ngày", ja: "日付" }, kind: "date" },
    { key: "start", header: { vi: "Bắt đầu", ja: "開始" } },
    { key: "end", header: { vi: "Kết thúc", ja: "終了" } },
    { key: "event", header: { vi: "Lễ", ja: "儀式" } },
    { key: "title", header: { vi: "Việc", ja: "内容" } },
    { key: "place", header: { vi: "Địa điểm", ja: "場所" } },
    { key: "owners", header: { vi: "Phụ trách", ja: "担当" } },
    { key: "side", header: { vi: "Bên", ja: "側" } },
    { key: "calendar", header: { vi: "Âm lịch / Lục diệu", ja: "旧暦・六曜" } },
    { key: "auspiciousNote", header: { vi: "Giờ đẹp", ja: "吉時" } },
    { key: "notes", header: { vi: "Ghi chú", ja: "備考" } },
  ],
  rows: scheduleExportRows,
};
