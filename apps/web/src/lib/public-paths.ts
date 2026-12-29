// Pure on purpose: proxy.ts imports it, and the proxy must not pull in @/lib/server.
export const PUBLIC_PATHS = [
  "/login",
  // 404 unless this is a demo deployment.
  "/demo",
  "/forgot-password",
  "/reset-password",
  "/invite/",
  "/api/auth/",
  "/api/health",
  "/no-access",
  // Guest-facing invitation: published page, per-guest page + RSVP, template assets, published images.
  "/i/",
  "/g/",
  "/t/",
  "/api/public/",
  // 404 unless public sign-up is on.
  "/terms",
  "/privacy",
  "/legal",
  "/signup",
] as const;

// A trailing-slash entry is a prefix; the others match exactly or as a directory ("/login/x").
export function isPublicPath(path: string): boolean {
  return PUBLIC_PATHS.some((p) =>
    p.endsWith("/") ? path.startsWith(p) : path === p || path.startsWith(`${p}/`),
  );
}
