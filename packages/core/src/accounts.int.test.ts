import { randomUUID } from "node:crypto";
import { createAuth, UnauthorizedError, type Auth } from "@app/auth";
import { eq, schema } from "@app/db";
import { afterAll, describe, expect, it } from "vitest";
import { createAccount, requireAdmin } from "./accounts.js";
import { ForbiddenError, InvalidStateError, ValidationError } from "./errors.js";
import { closeTestDb, testDb } from "./test/db.js";

const db = testDb();
afterAll(closeTestDb);

const auth: Auth = createAuth({ db, secret: "x".repeat(32), baseURL: "http://localhost:3000" });
const PASSWORD = "password-123";
const email = () => `${randomUUID()}@example.test`;

function sessionHeaders(responseHeaders: Headers): Headers {
  const setCookie = responseHeaders.get("set-cookie") ?? "";
  const tokenPair = /better-auth\.session_token=[^;,]+/.exec(setCookie)?.[0];
  if (!tokenPair) throw new Error(`no session_token cookie in: ${setCookie}`);
  return new Headers({ cookie: tokenPair });
}

describe("createAccount", () => {
  it("maps a taken email to the core email_taken reason", async () => {
    const e = email();
    await createAccount(auth, { email: e, name: "A", password: PASSWORD });
    const err = await createAccount(auth, { email: e, name: "B", password: PASSWORD }).catch(
      (x: unknown) => x,
    );
    expect(err).toBeInstanceOf(InvalidStateError);
    expect((err as InvalidStateError).code).toBe("email_taken");
  });

  it("maps a bad password length to a ValidationError on password", async () => {
    const err = await createAccount(auth, { email: email(), name: "A", password: "x" }).catch(
      (x: unknown) => x,
    );
    expect(err).toBeInstanceOf(ValidationError);
    expect((err as ValidationError).issues).toEqual([
      { path: "password", message: "password_length_invalid" },
    ]);
  });
});

describe("requireAdmin", () => {
  it("throws UnauthorizedError without a session", async () => {
    await expect(requireAdmin(auth, new Headers())).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it("throws core's ForbiddenError for a role=user session, succeeds once promoted", async () => {
    const e = email();
    await createAccount(auth, { email: e, name: "RBAC", password: PASSWORD });
    const { headers } = await auth.api.signInEmail({
      body: { email: e, password: PASSWORD },
      returnHeaders: true,
    });
    const h = sessionHeaders(headers);
    await expect(requireAdmin(auth, h)).rejects.toBeInstanceOf(ForbiddenError);
    await db.update(schema.user).set({ role: "admin" }).where(eq(schema.user.email, e));
    const session = await requireAdmin(auth, h);
    expect(session.user.role).toBe("admin");
  });
});
