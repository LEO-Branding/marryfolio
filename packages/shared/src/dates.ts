export type IsoDate = string;

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function parse(s: string): { y: number; m: number; d: number } | null {
  const match = ISO_RE.exec(s);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  // Date.UTC normalises overflow (Feb 30 -> Mar 2), so round-trip to reject it.
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
  return { y, m, d };
}

function format(y: number, m: number, d: number): IsoDate {
  const p = (n: number, w: number) => String(n).padStart(w, "0");
  return `${p(y, 4)}-${p(m, 2)}-${p(d, 2)}`;
}

export function isIsoDate(s: string): boolean {
  return parse(s) !== null;
}

function mustParse(s: string) {
  const p = parse(s);
  if (!p) throw new RangeError(`invalid ISO date: ${s}`);
  return p;
}

/** Adds whole months; the day is clamped to the target month's end per call. */
export function addMonths(date: IsoDate, months: number): IsoDate {
  if (!Number.isInteger(months) || months <= 0) {
    throw new RangeError(`months must be a positive integer: ${months}`);
  }
  const { y, m, d } = mustParse(date);
  const idx = y * 12 + (m - 1) + months;
  const ty = Math.floor(idx / 12);
  const tm = (idx % 12) + 1;
  const lastDay = new Date(Date.UTC(ty, tm, 0)).getUTCDate();
  return format(ty, tm, Math.min(d, lastDay));
}

/**
 * Calendar date of `now` in `timeZone`. Built from parts, not from a locale's date format: the
 * en-CA layout is an ICU detail that is not guaranteed to stay YYYY-MM-DD.
 */
export function todayIn(timeZone: string, now: Date): IsoDate {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? "";
  const iso = `${get("year")}-${get("month")}-${get("day")}`;
  if (!isIsoDate(iso)) throw new RangeError(`cannot derive an ISO date in ${timeZone}: ${iso}`);
  return iso;
}

/** `to - from` in whole days; UTC midnights so DST never skews the count. */
export function daysBetween(from: IsoDate, to: IsoDate): number {
  const a = mustParse(from);
  const b = mustParse(to);
  const ms = Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d);
  return Math.round(ms / 86_400_000);
}

/** dd/mm/yyyy from the parts, so no timezone can shift the day. */
export function formatViDate(d: IsoDate): string {
  const [y, m, day] = d.split("-");
  return `${day}/${m}/${y}`;
}

/** Adds whole calendar days (negative allowed); UTC arithmetic so DST never shifts the result. */
export function addDays(date: IsoDate, days: number): IsoDate {
  if (!Number.isInteger(days)) throw new RangeError(`days must be an integer: ${days}`);
  const { y, m, d } = mustParse(date);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return format(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}
