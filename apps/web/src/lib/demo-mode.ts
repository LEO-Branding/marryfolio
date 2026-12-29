// Pure on purpose: proxy.ts imports it, and the proxy must not pull in @/lib/server.
import { clientIp, clientKey, createRateLimiter } from "./rate-limit";

export { clientKey };

export const DEMO_PATH = "/demo";
export const DEMO_SESSION_PATH = "/api/demo/session";

/** The public demo, open to anyone without an account. Only "1" turns it on, as in the reset-demo job. */
export function demoMode(): boolean {
  return process.env.APP_DEMO_DEPLOYMENT === "1";
}

export type DemoRefusalReason = "blocked" | "busy" | "links" | "sampleGuest" | "keepEvents" | "full";

/** A demo refusal raised inside an action; lib/errors.ts words it. */
export class DemoRefusal extends Error {
  constructor(readonly reason: DemoRefusalReason) {
    super(`demo refusal: ${reason}`);
    this.name = "DemoRefusal";
  }
}

export type DemoVerdict = "read" | "action" | "export" | "write" | "signIn" | "blocked";

// Default deny: an API write missing here is refused, so a new route stays closed until someone opens it on purpose.
const OPEN_WRITES: Record<string, DemoVerdict> = {
  [`POST ${DEMO_SESSION_PATH}`]: "signIn",
  "POST /api/auth/sign-out": "write",
};

/** "action" is a POST to a page: lib/action.ts refuses and limits those, with a message the page can show. */
export function demoVerdict(method: string, rawPath: string): DemoVerdict {
  // An encoded letter must not turn an API path into "just a page".
  let pathname: string;
  try {
    pathname = decodeURIComponent(rawPath);
  } catch {
    return "blocked";
  }
  const read = method === "GET" || method === "HEAD";
  // Session lists show other visitors' addresses, and GET links here can change accounts.
  if (read && pathname.startsWith("/api/auth")) return pathname === "/api/auth/get-session" ? "read" : "blocked";
  // Built on request (CSV, XLSX): the reads that cost real CPU.
  if (read) return pathname.startsWith("/api/exports/") ? "export" : "read";
  if (pathname.startsWith("/api")) return OPEN_WRITES[`${method} ${pathname}`] ?? "blocked";
  return "action";
}

/** Hits per minute, per caller and for everybody together (the app runs as one container). */
export const DEMO_LIMITS = {
  write: { perIp: 60, total: 600 },
  // Each sign-in hashes a password, so it costs far more than other writes.
  signIn: { perIp: 15, total: 150 },
  export: { perIp: 10, total: 60 },
} as const;

export function createDemoLimiter(max: { perIp: number; total: number }): (headers: Headers) => boolean {
  const perIp = createRateLimiter({ windowMs: 60_000, max: max.perIp });
  const total = createRateLimiter({ windowMs: 60_000, max: max.total });
  return (headers) => perIp.hit(clientKey(clientIp(headers))) && total.hit("all");
}
