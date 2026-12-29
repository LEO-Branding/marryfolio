import type { Auth } from "./auth.js";

export class EmailTakenError extends Error {
  constructor() {
    super("email_taken");
    this.name = "EmailTakenError";
  }
}

export class PasswordLengthError extends Error {
  constructor() {
    super("password_length_invalid");
    this.name = "PasswordLengthError";
  }
}

// Postgres unique_violation, possibly wrapped by the driver/ORM (`cause`).
function isUniqueViolation(e: unknown): boolean {
  let cur: unknown = e;
  for (let i = 0; i < 5 && cur && typeof cur === "object"; i++) {
    if ((cur as { code?: unknown }).code === "23505") return true;
    cur = (cur as { cause?: unknown }).cause;
  }
  return false;
}

/** Server-side account creation (public sign-up is disabled). Mirrors better-auth's sign-up route. */
export async function createUserWithPassword(
  auth: Auth,
  /** emailVerified only when the caller has proved the address, e.g. by a mailed link. */
  input: { email: string; name: string; password: string; emailVerified?: boolean },
): Promise<{ userId: string }> {
  const ctx = await auth.$context;
  const { minPasswordLength, maxPasswordLength } = ctx.password.config;
  if (input.password.length < minPasswordLength || input.password.length > maxPasswordLength) {
    throw new PasswordLengthError();
  }
  const email = input.email.toLowerCase();
  if ((await ctx.internalAdapter.findUserByEmail(email))?.user) throw new EmailTakenError();

  const hash = await ctx.password.hash(input.password);
  let user;
  try {
    user = await ctx.internalAdapter.createUser(
      { email, name: input.name, emailVerified: input.emailVerified ?? false },
      { method: "email-password" },
    );
  } catch (e) {
    // Two concurrent creations with the same email: the unique index decides.
    if (isUniqueViolation(e)) throw new EmailTakenError();
    throw e;
  }
  try {
    await ctx.internalAdapter.linkAccount({
      userId: user.id,
      providerId: "credential",
      accountId: user.id,
      password: hash,
    });
  } catch (e) {
    // A user without a credential can never sign in and would block the email forever.
    await removeUserAfterFailure(auth, user.id, e);
    throw e;
  }
  return { userId: user.id };
}

/** Best-effort rollback of a half-created user; a failed cleanup is attached to the original error, never swallowed. */
export async function removeUserAfterFailure(auth: Auth, userId: string, original: unknown): Promise<void> {
  try {
    await (await auth.$context).internalAdapter.deleteUser(userId);
  } catch (cleanupError) {
    if (original instanceof Error) {
      Object.assign(original, { cleanupError });
    }
  }
}
