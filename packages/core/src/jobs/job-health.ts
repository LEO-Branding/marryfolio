/** "never" = no successful run on record; "stale" = last success older than maxAgeHours. */
export function jobHealth(
  lastOkAt: Date | null,
  now: Date,
  maxAgeHours: number,
): "ok" | "stale" | "never" {
  if (lastOkAt === null) return "never";
  return now.getTime() - lastOkAt.getTime() > maxAgeHours * 3_600_000 ? "stale" : "ok";
}
