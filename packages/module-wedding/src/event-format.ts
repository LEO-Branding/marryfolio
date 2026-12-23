import type { RenderEvent } from "@app/invitation-templates";
import type { IsoDate } from "@app/shared/dates";
import type { Locale } from "@app/shared/locale";
import type { EventKind } from "./events.js";

// The main banquet: the Vietnamese tiệc cưới, the Japanese 披露宴. A Japanese wedding day also has the ceremony
// before it and the 二次会 after it, so "first" or "last" of the day does not find it.
export const MAIN_RECEPTION_KINDS: ReadonlySet<string> = new Set(["vn_tiec_cuoi", "jp_hiroen"]);

export type LocalParts = { year: number; month: number; day: number; hour: number; minute: number; weekday: number };

const WEEKDAYS: Record<Locale, readonly string[]> = {
  vi: ["Chủ Nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy"],
  ja: ["日曜日", "月曜日", "火曜日", "水曜日", "木曜日", "金曜日", "土曜日"],
};

// Templates contract (core.schema.json event.display.startLabel); the invitation wording, not app UI text.
const JA_START: Partial<Record<EventKind, string>> = { jp_kyoshiki: "開式", jp_hiroen: "開宴" };

export function startLabel(kind: string, hasDoors: boolean, locale: Locale): string {
  if (locale === "ja") return JA_START[kind as EventKind] ?? "開始";
  return hasDoors && kind !== "other" ? "Khai tiệc" : "Vào lúc";
}

/** Wall-clock parts of `d` in `timeZone`; `weekday` 0 = Sunday. */
export function localParts(d: Date, timeZone: string): LocalParts {
  // formatToParts, not format(): numeric parts are stable across ICU versions, a locale's pattern is not.
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    hourCycle: "h23",
  }).formatToParts(d);
  const num = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value);
  const year = num("year");
  const month = num("month");
  const day = num("day");
  return { year, month, day, hour: num("hour"), minute: num("minute"), weekday: new Date(Date.UTC(year, month - 1, day)).getUTCDay() };
}

const pad2 = (n: number) => String(n).padStart(2, "0");

function dateLabel(year: number, month: number, day: number, locale: Locale): string {
  return locale === "ja" ? `${year}年${month}月${day}日` : `${pad2(day)}/${pad2(month)}/${year}`;
}

/** "10/12/2026" / "2026年12月10日" from the ISO parts, so no time zone can shift the day. */
export function formatDateLabel(iso: IsoDate, locale: Locale): string {
  const [y, m, d] = iso.split("-").map(Number);
  return dateLabel(y!, m!, d!, locale);
}

/** The invitation's preformatted date strings for one event, in `locale` and `timeZone`. */
export function formatEventDisplay(
  event: { kind: string; startsAt: Date; doorsAt: Date | null },
  locale: Locale,
  timeZone: string,
): RenderEvent["display"] {
  const p = localParts(event.startsAt, timeZone);
  const time = (q: LocalParts) => `${pad2(q.hour)}:${pad2(q.minute)}`;
  return {
    day: String(p.day),
    month: locale === "ja" ? `${p.month}月` : `Tháng ${p.month}`,
    year: String(p.year),
    dd: pad2(p.day),
    mm: pad2(p.month),
    weekday: WEEKDAYS[locale][p.weekday]!,
    date: dateLabel(p.year, p.month, p.day, locale),
    time: time(p),
    doorsTime: event.doorsAt === null ? "" : time(localParts(event.doorsAt, timeZone)),
    startLabel: startLabel(event.kind, event.doorsAt !== null, locale),
  };
}
