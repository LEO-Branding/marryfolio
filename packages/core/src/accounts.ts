import {
  createUserWithPassword,
  EmailTakenError,
  PasswordLengthError,
  requireUser,
  type Auth,
} from "@app/auth";
import { ForbiddenError, InvalidStateError, ValidationError } from "./errors.js";

/**
 * @app/auth cannot import @app/core, so it throws its own error types; every caller in the base goes
 * through here so only core's domain errors reach web and jobs.
 */
export async function createAccount(
  auth: Auth,
  input: { email: string; name: string; password: string; emailVerified?: boolean },
): Promise<{ userId: string }> {
  try {
    return await createUserWithPassword(auth, input);
  } catch (e) {
    if (e instanceof EmailTakenError) throw new InvalidStateError("email_taken");
    if (e instanceof PasswordLengthError) {
      throw new ValidationError([{ path: "password", message: "password_length_invalid" }]);
    }
    throw e;
  }
}

/** Server-side only. Requires the global `admin` role; throws UnauthorizedError or core's ForbiddenError. */
export async function requireAdmin(auth: Auth, headers: Headers) {
  const session = await requireUser(auth, headers);
  if (session.user.role !== "admin") throw new ForbiddenError("admin_required");
  return session;
}
