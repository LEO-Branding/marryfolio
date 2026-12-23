import type { Locale } from "./locale.js";

// formatToParts, not format(): the vi-VN pattern's separators vary across ICU versions.
function parts(d: Date, tz: string, withTime: boolean): Record<string, string> {
  const fmt = new Intl.DateTimeFormat("vi-VN", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    ...(withTime ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" as const } : {}),
  });
  return Object.fromEntries(fmt.formatToParts(d).map((p) => [p.type, p.value]));
}

/** "dd/MM/yyyy HH:mm" in the given IANA timezone. */
export function formatDateTimeIn(d: Date, tz: string): string {
  const p = parts(d, tz, true);
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`;
}

/** {@link formatDateTimeIn} for vi; "yyyy/MM/dd HH:mm" for ja, the order Japanese readers expect. */
export function formatDateTimeLocale(d: Date, tz: string, locale: Locale): string {
  if (locale === "vi") return formatDateTimeIn(d, tz);
  const p = parts(d, tz, true);
  return `${p.year}/${p.month}/${p.day} ${p.hour}:${p.minute}`;
}

/** "dd/MM/yyyy" in the given IANA timezone. */
export function formatDateIn(d: Date, tz: string): string {
  const p = parts(d, tz, false);
  return `${p.day}/${p.month}/${p.year}`;
}
