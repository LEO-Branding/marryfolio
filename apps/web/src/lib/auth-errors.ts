export type LoginErrorKey = "invalid" | "locked" | "rateLimited" | "failed";

/**
 * Maps a better-auth client sign-in error to an `errors.login` message key; its raw message is English. `locked`
 * matches `bannedUserMessage` in packages/auth/src/auth.ts: better-auth checks the ban after the password, so
 * showing it reveals nothing to someone without the password.
 */
export function loginErrorKey(error: { status?: number; code?: string } | null | undefined): LoginErrorKey {
  if (error?.status === 429) return "rateLimited";
  if (error?.code === "INVALID_EMAIL_OR_PASSWORD" || error?.status === 401) return "invalid";
  if (error?.code === "BANNED_USER") return "locked";
  return "failed";
}
