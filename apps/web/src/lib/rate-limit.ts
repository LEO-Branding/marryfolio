export type RateLimiter = {
  /** Counts one hit for `key`; true while the key is within `max` hits in its current window. */
  hit(key: string): boolean;
  /** Keys currently tracked (for tests). */
  size(): number;
};

/**
 * Fixed-window counter in process memory: the app runs as one container, so a per-process count is the real limit.
 * Expired keys are swept at most once per window, which bounds the map to the keys seen in about two windows.
 */
export function createRateLimiter({ windowMs, max }: { windowMs: number; max: number }): RateLimiter {
  const buckets = new Map<string, { start: number; count: number }>();
  let lastSweep = Date.now();
  return {
    hit(key) {
      const now = Date.now();
      if (now - lastSweep >= windowMs) {
        for (const [k, b] of buckets) if (now - b.start >= windowMs) buckets.delete(k);
        lastSweep = now;
      }
      const bucket = buckets.get(key);
      if (!bucket || now - bucket.start >= windowMs) {
        buckets.set(key, { start: now, count: 1 });
        return true;
      }
      bucket.count++;
      return bucket.count <= max;
    },
    size: () => buckets.size,
  };
}

/**
 * Rate-limit key for the caller, in the order packages/auth uses: `cf-connecting-ip` (the edge strips a
 * client-supplied one, docs/INSTALL.md, Security notes), then the first `x-forwarded-for` hop. Without either, every
 * caller shares the "unknown" bucket.
 */
export function clientIp(headers: Headers): string {
  const cf = headers.get("cf-connecting-ip")?.trim();
  if (cf) return cf;
  const first = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return first || "unknown";
}
