import { isPrintFormat, type PrintFormat } from "@app/invitation-templates";
import { isUuid } from "@app/module-wedding";
import type { GuestFilter } from "@/lib/guest-filter";

export type PrintCopy = "guest" | "shared";

export type PrintQuery = { format: PrintFormat; copy: PrintCopy; bleed: boolean; part: number; guestId: string | null; filter: GuestFilter };

const MAX_PART = 1000;
const SHARED_CONFLICTS = ["guest", "part", "side", "group", "status"];

/** `?format=&bleed=1&part=&guest=&side=&group=&status=`; null (400) for anything malformed. */
export function parsePrintQuery(q: URLSearchParams): PrintQuery | null {
  const format = q.get("format") ?? "a5";
  if (!isPrintFormat(format)) return null;
  const copyRaw = q.get("copy");
  if (copyRaw !== null && copyRaw !== "shared") return null;
  const copy: PrintCopy = copyRaw === "shared" ? "shared" : "guest";
  // One identical card for everyone: a guest, a part or a filter would contradict it.
  if (copy === "shared" && SHARED_CONFLICTS.some((key) => q.has(key))) return null;
  const bleed = q.get("bleed");
  if (bleed !== null && bleed !== "1") return null;
  const partRaw = q.get("part") ?? "1";
  if (!/^[1-9]\d{0,3}$/.test(partRaw) || Number(partRaw) > MAX_PART) return null;
  const guestId = q.get("guest");
  if (guestId !== null && !isUuid(guestId)) return null;
  return {
    format,
    copy,
    bleed: bleed === "1",
    part: Number(partRaw),
    guestId,
    filter: { side: q.get("side") ?? undefined, group: q.get("group") ?? undefined, status: q.get("status") ?? undefined },
  };
}

/**
 * For the print page: every malformed parameter is dropped on its own and the rest kept, so a bad `bleed` does
 * not turn a one-guest view into the whole list. The document route stays strict (400).
 */
export function parsePrintQueryLenient(q: URLSearchParams): PrintQuery {
  const kept = new URLSearchParams();
  for (const [key, value] of q) {
    const alone = new URLSearchParams({ [key]: value });
    if (parsePrintQuery(alone) !== null) kept.set(key, value);
  }
  if (kept.get("copy") === "shared") for (const key of SHARED_CONFLICTS) kept.delete(key);
  return parsePrintQuery(kept)!;
}

/** The query string for a document URL; empty filter values are left out. */
export function printQueryString(q: Omit<PrintQuery, "guestId" | "copy"> & { guestId?: string | null; copy?: PrintCopy }): string {
  const params = new URLSearchParams({ format: q.format });
  if (q.copy === "shared") params.set("copy", "shared");
  if (q.bleed) params.set("bleed", "1");
  if (q.copy === "shared") return params.toString();
  if (q.part !== 1) params.set("part", String(q.part));
  if (q.guestId) params.set("guest", q.guestId);
  for (const key of ["side", "group", "status"] as const) {
    const v = q.filter[key];
    if (v) params.set(key, v);
  }
  return params.toString();
}
