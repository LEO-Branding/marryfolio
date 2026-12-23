import type { IsoDate } from "@app/shared/dates";
import { formatDateIn, formatDateTimeLocale } from "@app/shared/format";
import type { Locale } from "@app/shared/locale";

// Subpath, not the root barrel: this runs in client components, and the barrel pulls in the DB driver.
export { formatDateIn, formatDateTimeIn, formatMoney, formatVnd } from "@app/shared/format";

/** An IsoDate is already a calendar day (no zone shift); a Date is a point in time and needs the tenant zone. */
export function formatDate(d: IsoDate | Date, tz: string): string {
  if (typeof d === "string") {
    const [y, m, day] = d.split("-");
    return `${day}/${m}/${y}`;
  }
  return formatDateIn(d, tz);
}

/** Date and time in the UI locale; the same form mails use (formatDateTimeLocale), so a page and a mail agree. */
export function formatDateTimeFor(d: Date, tz: string, locale: Locale): string {
  return formatDateTimeLocale(d, tz, locale);
}

export function formatNumber(n: number): string {
  return Math.trunc(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

/** 90 -> "1h30", 45 -> "0h45", 120 -> "2h". */
export function formatMinutes(m: number): string {
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest === 0 ? `${h}h` : `${h}h${String(rest).padStart(2, "0")}`;
}
