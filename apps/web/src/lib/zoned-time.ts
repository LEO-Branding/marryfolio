const INPUT_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/** Wall clock of `d` in `timeZone` as milliseconds of a UTC date with the same fields. */
function wallClockMs(d: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
    hourCycle: "h23",
  }).formatToParts(d);
  const n = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value);
  return Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second"));
}

/**
 * The instant a `<input type="datetime-local">` value means in the tenant's time zone, or null when the value is
 * malformed or not a real date. A wall time skipped by a DST jump resolves to the instant just after the gap.
 */
export function fromZonedInput(value: string, timeZone: string): Date | null {
  const m = INPUT_RE.exec(value);
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number) as [number, number, number, number, number];
  const asUtc = Date.UTC(y, mo - 1, d, h, mi);
  const check = new Date(asUtc);
  if (check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d || h > 23 || mi > 59) return null;
  // Two passes: the offset at the first guess can differ from the offset at the answer near a DST change.
  let t = asUtc - (wallClockMs(new Date(asUtc), timeZone) - asUtc);
  t = asUtc - (wallClockMs(new Date(t), timeZone) - t);
  return new Date(t);
}

/** `yyyy-MM-ddTHH:mm` of `d` in `timeZone`, the value format of `<input type="datetime-local">`. */
export function toZonedInput(d: Date, timeZone: string): string {
  return new Date(wallClockMs(d, timeZone)).toISOString().slice(0, 16);
}
