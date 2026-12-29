import { createHmac } from "node:crypto";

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

/** One household or office owns a whole IPv6 /64, so counting single addresses would limit nobody. */
export function clientKey(ip: string): string {
  if (!ip.includes(":")) return ip;
  // IPv4-mapped (::ffff:203.0.113.7): the IPv4 address is the caller.
  if (ip.includes(".")) return ip.slice(ip.lastIndexOf(":") + 1);
  const [head = "", tail] = ip.toLowerCase().split("::");
  const left = head === "" ? [] : head.split(":");
  const right = tail ? tail.split(":") : [];
  const zeros = tail === undefined ? [] : Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0");
  const groups = [...left, ...zeros, ...right].slice(0, 4).map((g) => g.replace(/^0+(?=.)/, ""));
  return `${groups.join(":")}::/64`;
}

/** The caller as stored with a request row: keyed, so a database dump does not give the addresses back. */
export function clientIpHash(headers: Headers, secret: string): string {
  return createHmac("sha256", secret).update(clientKey(clientIp(headers))).digest("hex");
}
