import { randomInt } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createDb, schema, eq, type Db } from "@app/db";
import { admin } from "better-auth/plugins";
import { ADMIN_DISABLED_PATHS, createAuth, type Auth } from "./auth.js";
import { createUserWithPassword } from "./users.js";
import { requireUser, UnauthorizedError } from "./guards.js";

const url = process.env.DATABASE_URL;

type SqlClient = ReturnType<typeof createDb>["sql"];

const PASSWORD = "password-123";

/** Lấy cặp cookie session_token từ header set-cookie của better-auth. */
function sessionHeaders(responseHeaders: Headers): Headers {
  const setCookie = responseHeaders.get("set-cookie") ?? "";
  const tokenPair = /better-auth\.session_token=[^;,]+/.exec(setCookie)?.[0];
  if (!tokenPair) throw new Error(`no session_token cookie in: ${setCookie}`);
  return new Headers({ cookie: tokenPair });
}

describe("auth integration", () => {
  // Design rule: thiếu DATABASE_URL phải fail to tiếng, không skip lặng lẽ.
  if (!url) throw new Error("DATABASE_URL required for integration tests (start local postgres)");

  let auth: Auth;
  let db: Db;
  let sql: SqlClient;

  beforeAll(() => {
    ({ db, sql } = createDb(url, { max: 1 }));
    auth = createAuth({
      db,
      secret: "x".repeat(32),
      baseURL: "http://localhost:3000",
    });
  });

  it("creates a user with default role=user", async () => {
    const email = `t${Date.now()}@example.com`;
    await createUserWithPassword(auth, { email, password: PASSWORD, name: "Test" });

    const persisted = await db.query.user.findFirst({
      where: (u, { eq }) => eq(u.email, email),
    });
    expect(persisted).toBeDefined();
    expect(persisted?.role).toBe("user");
  });

  describe("session activeTenantId", () => {
    const email = `tenant${Date.now()}@example.com`;
    let headers: Headers;
    let tenantId: string;

    beforeAll(async () => {
      const [tenant] = await db
        .insert(schema.tenants)
        .values({ name: "Auth test", slug: `auth-test-${Date.now()}` })
        .returning({ id: schema.tenants.id });
      tenantId = tenant!.id;
      await createUserWithPassword(auth, { email, password: PASSWORD, name: "Tenant Test" });
      const { headers: resHeaders } = await auth.api.signInEmail({
        body: { email, password: PASSWORD },
        returnHeaders: true,
      });
      headers = sessionHeaders(resHeaders);
    });

    afterAll(async () => {
      await db.delete(schema.user).where(eq(schema.user.email, email));
      await db.delete(schema.tenants).where(eq(schema.tenants.id, tenantId));
    });

    it("is null on a new session", async () => {
      const session = await auth.api.getSession({ headers });
      expect(session?.session.activeTenantId).toBeNull();
    });

    it("reflects the database row on the next request", async () => {
      await sql`update session set active_tenant_id = ${tenantId} where user_id = (select id from "user" where email = ${email})`;
      const session = await auth.api.getSession({ headers });
      expect(session?.session.activeTenantId).toBe(tenantId);
    });
  });

  describe("client cannot self-promote or pick a tenant", () => {
    const email = `selfpromote${Date.now()}@example.com`;
    let headers: Headers;
    let userId: string;
    let sessionId: string;

    beforeAll(async () => {
      ({ userId } = await createUserWithPassword(auth, { email, password: PASSWORD, name: "Self" }));
      const { headers: resHeaders } = await auth.api.signInEmail({
        body: { email, password: PASSWORD },
        returnHeaders: true,
      });
      headers = sessionHeaders(resHeaders);
      sessionId = (await auth.api.getSession({ headers }))!.session.id;
    });

    afterAll(async () => {
      await db.delete(schema.user).where(eq(schema.user.email, email));
    });

    // Without an Origin header better-auth answers 403 MISSING_OR_NULL_ORIGIN before it reads the body,
    // which would make every rejection below pass for the wrong reason.
    const post = (path: string, body: unknown) => {
      const h = new Headers(headers);
      h.set("content-type", "application/json");
      h.set("origin", "http://localhost:3000");
      return auth.handler(
        new Request(`http://localhost:3000/api/auth/${path}`, {
          method: "POST",
          headers: h,
          body: JSON.stringify(body),
        }),
      );
    };

    const expectFieldRejected = async (path: string, body: unknown) => {
      const res = await post(path, body);
      expect(res.status, `${path} ${JSON.stringify(body)}`).toBe(400);
      expect(((await res.json()) as { code?: string }).code, `${path} ${JSON.stringify(body)}`).toBe("FIELD_NOT_ALLOWED");
    };

    it("update-user with only a name reaches field validation and succeeds", async () => {
      const res = await post("update-user", { name: "Renamed" });
      expect(res.status).toBe(200);
      const [row] = await db.select().from(schema.user).where(eq(schema.user.id, userId));
      expect(row?.name).toBe("Renamed");
    });

    it("update-user cannot set role or ban columns", async () => {
      for (const body of [{ role: "admin" }, { role: "admin", name: "Hacked" }, { banned: false, banReason: "x" }]) {
        await expectFieldRejected("update-user", body);
      }
      const [row] = await db.select().from(schema.user).where(eq(schema.user.id, userId));
      expect(row).toMatchObject({ role: "user", banned: false, banReason: null });
      expect(row?.name).not.toBe("Hacked");
      expect((await auth.api.getSession({ headers }))?.user.role).toBe("user");
    });

    it("no endpoint sets session.activeTenantId", async () => {
      const [tenant] = await db
        .insert(schema.tenants)
        .values({ name: "Pick", slug: `pick-${Date.now()}` })
        .returning({ id: schema.tenants.id });
      try {
        await expectFieldRejected("update-session", { activeTenantId: tenant!.id });
        // Not a user field at all, so better-auth ignores it and finds nothing to update.
        for (const path of ["update-user", "admin/update-user"]) {
          expect((await post(path, { activeTenantId: tenant!.id })).status, path).toBeGreaterThanOrEqual(400);
        }
        const [row] = await db.select().from(schema.session).where(eq(schema.session.id, sessionId));
        expect(row?.activeTenantId).toBeNull();
      } finally {
        await db.delete(schema.tenants).where(eq(schema.tenants.id, tenant!.id));
      }
    });
  });

  it("every endpoint the installed admin plugin registers is disabled", () => {
    const registered = Object.values(admin().endpoints).map((e) => (e as { path: string }).path);
    expect(registered.length).toBeGreaterThan(0);
    expect(registered.filter((p) => !(ADMIN_DISABLED_PATHS as readonly string[]).includes(p))).toEqual([]);
  });

  it("requireUser throws UnauthorizedError without a session", async () => {
    await expect(requireUser(auth, new Headers())).rejects.toBeInstanceOf(UnauthorizedError);
  });

  describe("password reset and rate limits", () => {
    const ORIGIN = "http://localhost:3000";
    // Limiter rows are shared by every auth instance and outlive the run, so each test uses its own random IPs.
    const newIp = () => `10.${randomInt(1, 256)}.${randomInt(256)}.${randomInt(256)}`;
    function post(a: Auth, path: string, body: unknown, ip: string) {
      return a.handler(
        new Request(`${ORIGIN}/api/auth${path}`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: ORIGIN, "cf-connecting-ip": ip },
          body: JSON.stringify(body),
        }),
      );
    }
    function fresh(onResetPassword?: (a: { email: string; url: string }) => Promise<void>) {
      return createAuth({
        db,
        secret: "x".repeat(32),
        baseURL: ORIGIN,
        ...(onResetPassword ? { onResetPassword } : {}),
      });
    }

    it("reset request returns 200 for known and unknown email, and calls onResetPassword once for the known one with a /reset-password url", async () => {
      const email = `reset${Date.now()}@example.com`;
      await createUserWithPassword(auth, { email, password: PASSWORD, name: "Reset" });
      const onReset = vi.fn(async () => undefined);
      const a = fresh(onReset);
      const body = { redirectTo: "/reset-password" };
      const ip = newIp();
      const known = await post(a, "/request-password-reset", { email, ...body }, ip);
      const unknown = await post(a, "/request-password-reset", { email: `nobody${Date.now()}@example.com`, ...body }, ip);
      expect(known.status).toBe(200);
      expect(unknown.status).toBe(200);
      expect(onReset).toHaveBeenCalledTimes(1);
      const arg = (onReset.mock.calls[0] as unknown as [{ email: string; url: string }])[0];
      expect(arg.email).toBe(email);
      expect(arg.url).toContain("/reset-password/");
      await db.delete(schema.user).where(eq(schema.user.email, email));
    });

    it("completing a password reset deletes the user's other sessions", async () => {
      const email = `resetsess${Date.now()}@example.com`;
      const { userId } = await createUserWithPassword(auth, { email, password: PASSWORD, name: "Reset" });
      await auth.api.signInEmail({ body: { email, password: PASSWORD } });
      await auth.api.signInEmail({ body: { email, password: PASSWORD } });
      const sessionsOf = () => db.select().from(schema.session).where(eq(schema.session.userId, userId));
      expect((await sessionsOf()).length).toBeGreaterThanOrEqual(2);

      let resetUrl = "";
      const a = fresh(async ({ url }) => {
        resetUrl = url;
      });
      const ip = newIp();
      await post(a, "/request-password-reset", { email, redirectTo: "/reset-password" }, ip);
      const token = /\/reset-password\/([^?]+)/.exec(resetUrl)?.[1];
      if (!token) throw new Error(`no reset token in ${resetUrl}`);
      const done = await post(a, "/reset-password", { newPassword: "another-pass-456", token }, ip);
      expect(done.status).toBe(200);

      expect(await sessionsOf()).toEqual([]);
      await db.delete(schema.user).where(eq(schema.user.email, email));
    });

    it("sign-in rate limit is per client ip and kept in the database", async () => {
      const a = fresh();
      const bad = { email: "nobody@example.com", password: "wrong-password" };
      const ip = newIp();
      for (let i = 0; i < 60; i++) {
        expect((await post(a, "/sign-in/email", bad, ip)).status).not.toBe(429);
      }
      expect((await post(a, "/sign-in/email", bad, ip)).status).toBe(429);
      expect((await post(a, "/sign-in/email", bad, newIp())).status).not.toBe(429);

      // The memory store is module-global, so only the row proves the counter survives a restart.
      const row = eq(schema.rateLimit.key, `${ip}|/sign-in/email`);
      expect(await db.select().from(schema.rateLimit).where(row)).toHaveLength(1);
      await db.delete(schema.rateLimit).where(row);
      expect((await post(a, "/sign-in/email", bad, ip)).status).not.toBe(429);
    }, 180_000); // each failed sign-in hashes a password

    it("opening a reset link keeps the token out of the limiter; performing the reset is still counted", async () => {
      const a = fresh();
      const ip = newIp();
      const token = `tok${randomInt(1e9)}${Date.now()}`;
      await a.handler(
        new Request(`${ORIGIN}/api/auth/reset-password/${token}?callbackURL=%2Freset-password`, {
          headers: { "cf-connecting-ip": ip },
        }),
      );
      const rows = (path: string) => db.select().from(schema.rateLimit).where(eq(schema.rateLimit.key, `${ip}|${path}`));
      expect(await rows(`/reset-password/${token}`)).toHaveLength(0);
      await post(a, "/reset-password", { newPassword: "another-pass-456", token }, ip);
      expect(await rows("/reset-password")).toHaveLength(1);
      await db.delete(schema.rateLimit).where(eq(schema.rateLimit.key, `${ip}|/reset-password`));
    });

    it("get-session is not throttled by the global rule", async () => {
      const a = fresh();
      const ip = newIp();
      for (let i = 0; i < 150; i++) {
        const res = await a.handler(
          new Request(`${ORIGIN}/api/auth/get-session`, { headers: { "cf-connecting-ip": ip } }),
        );
        expect(res.status).not.toBe(429);
      }
    });

    it("password reset request is limited to 30 per hour per ip", async () => {
      const a = fresh(async () => undefined);
      const req = { email: "nobody@example.com", redirectTo: "/reset-password" };
      const ip = newIp();
      for (let i = 0; i < 30; i++) {
        expect((await post(a, "/request-password-reset", req, ip)).status).toBe(200);
      }
      expect((await post(a, "/request-password-reset", req, ip)).status).toBe(429);
    });
  });
});
