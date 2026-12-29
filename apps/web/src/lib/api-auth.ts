import { UnauthorizedError } from "@app/auth";
import { ForbiddenError, NotFoundError, ValidationError } from "@app/core";

// admin_required: core requireAdmin. Plain "forbidden" stays with the caller, which has its own message.
const AUTHZ_CODES = ["no_membership", "unknown_role", "admin_required"];

/**
 * HTTP status for an auth failure in a route handler, or null when `err` is something else.
 * A session alone is not enough: disabled members can still sign in, so routes must also resolve
 * a membership (resolveContext), whose absence is no_membership -> 403. A role a vertical removed
 * (unknown_role) fails closed the same way.
 */
export function authErrorStatus(err: unknown): 401 | 403 | null {
  if (err instanceof UnauthorizedError) return 401;
  if (err instanceof ForbiddenError && AUTHZ_CODES.includes(err.code)) return 403;
  return null;
}

/**
 * JSON response for an error a file/export route can raise, or null for anything else (the route
 * logs it and answers 500). API routes never redirect: the proxy and this helper both answer JSON.
 */
export function apiErrorResponse(err: unknown): Response | null {
  const auth = authErrorStatus(err);
  if (auth === 401) return Response.json({ error: "unauthenticated" }, { status: 401 });
  if (err instanceof ForbiddenError && err.code === "feature_not_in_plan")
    return Response.json({ error: "feature_not_in_plan" }, { status: 403 });
  if (auth === 403 || err instanceof ForbiddenError) return Response.json({ error: "forbidden" }, { status: 403 });
  if (err instanceof NotFoundError) return Response.json({ error: "not_found" }, { status: 404 });
  if (err instanceof ValidationError) {
    const message = err.issues[0]?.message;
    if (message === "too_large") return Response.json({ error: "too_large" }, { status: 413 });
    if (message === "quota_exceeded") return Response.json({ error: "quota_exceeded" }, { status: 413 });
    if (message === "type_rejected") return Response.json({ error: "type_rejected" }, { status: 415 });
    return Response.json({ error: "invalid" }, { status: 400 });
  }
  return null;
}
