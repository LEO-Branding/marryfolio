import { formatAmLich, rokuyo, toLunar, type LunarDate, type Rokuyo } from "@app/calendar";
import type { IsoDate } from "@app/shared/dates";
import type { Locale } from "@app/shared/locale";
import { formatDateLabel, localParts } from "../event-format.js";
import type { Market } from "../weddings.js";
import type { ScheduleItem } from "./items.js";

export type ScheduleDay = {
  date: IsoDate;
  dateLabel: string;
  /** Lunar date of a Vietnamese wedding, in the reader's language; vn market only. */
  lunarLabel: string | null;
  /** 六曜; jp market only. */
  rokuyo: Rokuyo | null;
  taian: boolean;
  items: ScheduleItem[];
};

const pad2 = (n: number) => String(n).padStart(2, "0");

/** A Vietnamese wedding's lunar date in the reader's language: "ngày 8 tháng 9 năm Bính Ngọ" or "旧暦9月8日". */
function lunarLabel(date: LunarDate, locale: Locale): string {
  if (locale === "vi") return formatAmLich(date);
  return `旧暦${date.leap ? "閏" : ""}${date.month}月${date.day}日`;
}

/** Groups items by their wall-clock day in `timeZone`, days and items ascending. */
export function groupScheduleByDay(
  items: ScheduleItem[],
  opts: { timeZone: string; market: Market; locale: Locale },
): ScheduleDay[] {
  const sorted = [...items].sort(
    (a, b) => a.startsAt.getTime() - b.startsAt.getTime() || a.sort - b.sort || a.id.localeCompare(b.id),
  );
  const byDate = new Map<IsoDate, { y: number; m: number; d: number; items: ScheduleItem[] }>();
  for (const it of sorted) {
    const p = localParts(it.startsAt, opts.timeZone);
    const date = `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
    const day = byDate.get(date) ?? { y: p.year, m: p.month, d: p.day, items: [] };
    day.items.push(it);
    byDate.set(date, day);
  }
  // Map keeps insertion order, and items were sorted by time, so days are already ascending.
  return [...byDate].map(([date, { y, m, d, items: dayItems }]) => {
    const roku = opts.market === "jp" ? rokuyo(y, m, d) : null;
    return {
      date,
      dateLabel: formatDateLabel(date, opts.locale),
      // Lunar dates are Vietnam-local (UTC+7), not the tenant time zone.
      lunarLabel: opts.market === "vn" ? lunarLabel(toLunar(y, m, d, 7), opts.locale) : null,
      rokuyo: roku,
      taian: roku === "大安",
      items: dayItems,
    };
  });
}
