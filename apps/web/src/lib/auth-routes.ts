// better-auth counts a request in the rate_limit table before it routes it, keyed by IP and path, so every unknown
// path would add a row and never reach a limit. Only what the app calls over HTTP gets through; server code uses
// auth.api, which does not pass here. A new client call or mailed link needs its line.
const ENDPOINTS = new Set([
  "GET /api/auth/get-session",
  "POST /api/auth/sign-in/email",
  "POST /api/auth/sign-out",
  "POST /api/auth/request-password-reset",
  "POST /api/auth/reset-password",
]);

/** The link in the reset mail. Its token is 24 characters; the bound leaves room without letting a path grow. */
const RESET_LINK = /^GET \/api\/auth\/reset-password\/[A-Za-z0-9_-]{1,128}$/;

export function authRouteAllowed(req: Request): boolean {
  const route = `${req.method} ${new URL(req.url).pathname}`;
  return ENDPOINTS.has(route) || RESET_LINK.test(route);
}
