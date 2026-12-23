/**
 * Single HTTP byte range, inclusive. `null` = serve the whole file (no header, or a unit other than
 * bytes, which RFC 9110 lets a server ignore); "invalid" = answer 416. Multi-range is invalid:
 * browsers' media elements send one range, and a multipart reply is not worth the code.
 */
export function parseRange(header: string | null, size: number): { start: number; end: number } | "invalid" | null {
  if (header === null || !header.startsWith("bytes=")) return null;
  const m = /^(\d*)-(\d*)$/.exec(header.slice("bytes=".length).trim());
  if (!m || (m[1] === "" && m[2] === "") || size <= 0) return "invalid";
  if (m[1] === "") {
    const n = Number(m[2]);
    return n === 0 ? "invalid" : { start: Math.max(0, size - n), end: size - 1 };
  }
  const start = Number(m[1]);
  const end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  return start >= size || start > end ? "invalid" : { start, end };
}
