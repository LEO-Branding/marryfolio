// Next 16: file convention `middleware.ts` đã bị deprecated và đổi tên thành `proxy.ts`
// (xem node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/proxy.md).
//
// Chỉ là UX guard (redirect sớm) — kiểm tra quyền THẬT nằm server-side (getContext/requireUser).
// KHÔNG import @/lib/server ở đây (postgres/pino không chạy được ở tầng proxy/edge).
// getSessionCookie chỉ đọc cookie (kể cả biến thể __Secure- prefix), không truy vấn DB.
import { NextRequest, NextResponse } from "next/server";
import { getSessionCookie } from "better-auth/cookies";
import { createDemoLimiter, DEMO_LIMITS, DEMO_PATH, demoMode, demoVerdict } from "./lib/demo-mode";
import { isPublicPath } from "./lib/public-paths";

const demoAllows = {
  write: createDemoLimiter(DEMO_LIMITS.write),
  signIn: createDemoLimiter(DEMO_LIMITS.signIn),
  export: createDemoLimiter(DEMO_LIMITS.export),
};
// Password pages are useless on a demo: nobody has an account and /api/auth/* is closed.
const DEMO_REPLACED_PAGES = ["/login", "/forgot-password", "/reset-password"];

export function proxy(req: NextRequest) {
  if (!demoMode()) {
    // The page itself decides between the home page, the app and sign-in. Exact match only: as an entry of
    // PUBLIC_PATHS, "/" would be a prefix of every path.
    return req.nextUrl.pathname === "/" ? NextResponse.next() : guard(req, "/login");
  }
  const res = demoGate(req);
  res.headers.set("X-Robots-Tag", "noindex, nofollow");
  return res;
}

/** The only gate for API writes on a demo deployment; server actions have theirs in lib/action.ts. */
function demoGate(req: NextRequest): NextResponse {
  const { pathname } = req.nextUrl;
  const verdict = demoVerdict(req.method, pathname);
  if (verdict === "blocked") return NextResponse.json({ error: "demo_blocked" }, { status: 403 });
  if (verdict !== "read" && verdict !== "action" && !demoAllows[verdict](req.headers)) {
    // The sign-in is a plain form post, so its answer is a page, not JSON.
    return verdict === "signIn"
      ? NextResponse.redirect(new URL(`${DEMO_PATH}?error=busy`, req.url), 303)
      : NextResponse.json({ error: "demo_busy" }, { status: 429 });
  }
  if (verdict === "signIn") return NextResponse.next();
  if (DEMO_REPLACED_PAGES.includes(pathname)) return NextResponse.redirect(new URL(DEMO_PATH, req.url));
  return guard(req, DEMO_PATH);
}

function guard(req: NextRequest, entry: string): NextResponse {
  if (isPublicPath(req.nextUrl.pathname)) return NextResponse.next();
  const sessionCookie = getSessionCookie(req);
  if (!sessionCookie) {
    // API routes never redirect: a fetch client would follow it and parse the login page as the answer.
    if (req.nextUrl.pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
    }
    return NextResponse.redirect(new URL(entry, req.url));
  }
  return NextResponse.next();
}

export const config = {
  // Exclusion form: every route is guarded unless it is a static asset or listed in PUBLIC_PATHS,
  // so a new vertical route is protected by default. Next needs a statically analyzable literal.
  // The guest-facing prefixes (/g/, /i/, /t/, /api/public/) skip the proxy entirely: for a matched POST Next
  // buffers the whole body (up to proxyClientMaxBodySize) before the route runs, which would defeat the RSVP
  // route's rate limit and 64 KiB cap. The proxy only lets them through anyway.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|g/|i/|t/|api/public/|.*\\.(?:svg|png|jpg|ico|webp)$).*)"],
};
