import { randomInt, randomUUID } from "node:crypto";
import { closeTestDb, testDb } from "@app/core/test";
import { schema, sql } from "@app/db";
import { afterAll, describe, expect, it, vi } from "vitest";

const mail = vi.hoisted(() => ({ resetUrl: "" }));
vi.mock("server-only", () => ({}));
// The real auth instance, on the test database: only the app's env wiring is replaced.
vi.mock("@/lib/server", async () => {
  const { createAuth } = await import("@app/auth");
  const { testDb } = await import("@app/core/test");
  return {
    auth: createAuth({
      db: testDb(),
      secret: "x".repeat(32),
      baseURL: "http://localhost:3000",
      onResetPassword: async ({ url }) => {
        mail.resetUrl = url;
      },
    }),
  };
});

import { createUserWithPassword } from "@app/auth";
import { auth } from "@/lib/server";
import { GET, POST } from "./[...all]/route";

const db = testDb();
afterAll(closeTestDb);

const ORIGIN = "http://localhost:3000";
const PASSWORD = "password-123";
const newIp = () => `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`;
const call = (method: "GET" | "POST", path: string, over: { ip?: string; body?: unknown; cookie?: string } = {}) => {
  const req = new Request(`${ORIGIN}/api/auth${path}`, {
    method,
    headers: {
      "cf-connecting-ip": over.ip ?? newIp(),
      origin: ORIGIN,
      ...(over.body === undefined ? {} : { "content-type": "application/json" }),
      ...(over.cookie ? { cookie: over.cookie } : {}),
    },
    ...(over.body === undefined ? {} : { body: JSON.stringify(over.body) }),
  });
  return (method === "GET" ? GET : POST)(req);
};
const counters = (path: string) =>
  db.select().from(schema.rateLimit).where(sql`${schema.rateLimit.key} like ${`%|${path}`}`);

describe("/api/auth", () => {
  it.each(["GET", "POST"] as const)("answers %s of an unknown path 404 without a limiter row", async (method) => {
    for (const path of [`/${randomUUID()}`, `/${randomUUID()}${"a".repeat(5000)}`]) {
      expect((await call(method, path)).status).toBe(404);
      expect(await counters(path)).toHaveLength(0);
    }
  });

  it("answers 404 for a used endpoint with the wrong method, and for an overlong reset token", async () => {
    expect((await call("GET", "/sign-in/email")).status).toBe(404);
    expect((await call("POST", "/get-session")).status).toBe(404);
    const long = `/reset-password/${"a".repeat(5000)}`;
    expect((await call("GET", `${long}?callbackURL=%2Freset-password`)).status).toBe(404);
  });

  it("still signs in, reads the session, signs out and resets a password", async () => {
    const email = `${randomUUID()}@example.test`;
    await createUserWithPassword(auth, { email, name: "K", password: PASSWORD });

    const signedIn = await call("POST", "/sign-in/email", { body: { email, password: PASSWORD } });
    expect(signedIn.status).toBe(200);
    const cookie = signedIn.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    const session = await call("GET", "/get-session", { cookie });
    expect(await session.json()).toMatchObject({ user: { email } });
    expect((await call("POST", "/sign-out", { cookie, body: {} })).status).toBe(200);
    expect(await (await call("GET", "/get-session", { cookie })).json()).toBeNull();

    const asked = await call("POST", "/request-password-reset", { body: { email, redirectTo: "/reset-password" } });
    expect(asked.status).toBe(200);
    // The link exactly as the mail carries it.
    const link = mail.resetUrl.slice(`${ORIGIN}/api/auth`.length);
    const opened = await call("GET", link);
    expect(opened.status).toBe(302);
    const location = new URL(opened.headers.get("location")!, ORIGIN);
    expect(location.pathname).toBe("/reset-password");
    const token = location.searchParams.get("token");
    const done = await call("POST", "/reset-password", { body: { newPassword: "another-pass-456", token } });
    expect(done.status).toBe(200);
    expect((await call("POST", "/sign-in/email", { body: { email, password: "another-pass-456" } })).status).toBe(200);
  });
});
