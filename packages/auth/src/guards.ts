import type { Auth } from "./auth.js";

export class UnauthorizedError extends Error {
  override name = "UnauthorizedError";
  readonly status = 401;
}
/** Server-side only. Trả session hoặc ném UnauthorizedError. */
export async function requireUser(auth: Auth, headers: Headers) {
  const session = await auth.api.getSession({ headers });
  if (!session) throw new UnauthorizedError("Not authenticated");
  return session;
}
