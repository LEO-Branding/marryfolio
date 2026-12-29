import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ cookies: new Map<string, string>() }));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "cf-connecting-ip": "203.0.113.9" }),
  cookies: async () => ({
    get: (name: string) => {
      const value = state.cookies.get(name);
      return value === undefined ? undefined : { value };
    },
    set: (name: string, value: string) => state.cookies.set(name, value),
  }),
}));
// The real auth, without the Next cookie plugin: a session cookie needs a request.
vi.mock("@/lib/server", async () => {
  const { testDb } = await import("@app/core/test");
  const { createAuth } = await import("@app/auth");
  const db = testDb();
  return {
    db,
    auth: createAuth({ db, secret: "s".repeat(32), baseURL: "http://localhost:3000" }),
    logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
  };
});

import { mailTemplates, appName } from "@app/app-config";
import { peekSignup, requestSignup, SIGNUP_LIMITS } from "@app/core";
import { closeTestDb, testDb } from "@app/core/test";
import { eq, schema } from "@app/db";
import { LOCALE_COOKIE } from "@/i18n/locale-cookie";
import { auth, logger } from "@/lib/server";
import { completeSignupAction } from "./actions";

const db = testDb();
afterAll(closeTestDb);
beforeEach(() => {
  state.cookies.clear();
  vi.stubEnv("APP_PUBLIC_SIGNUP", "1");
  vi.stubEnv("APP_DEMO_DEPLOYMENT", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function newLink(): Promise<{ email: string; token: string }> {
  const email = `${randomUUID()}@example.test`;
  await requestSignup(db, {
    email,
    ipHash: randomUUID(),
    locale: "vi",
    termsVersion: "2026-01-01",
    mail: { templates: mailTemplates, baseUrl: "http://localhost:3000", mailDomain: "mail.example.test", appName },
  // Every run adds rows to the shared database, so the site limit is out of the way here.
  }, { ...SIGNUP_LIMITS, sitePerDay: Number.MAX_SAFE_INTEGER });
  const [mail] = await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.toAddress, email));
  const token = /\/signup\/([A-Za-z0-9_-]{43})/.exec(mail!.bodyText)![1]!;
  return { email, token };
}

const submit = (token: string, patch: Record<string, string> = {}) => {
  const f = new FormData();
  const values = { token, name: "Người Dùng", password: "correct-horse-battery", workspaceName: "結婚式", country: "jp", ...patch };
  for (const [k, v] of Object.entries(values)) f.append(k, v);
  return completeSignupAction(null, f);
};

const INVALID = {
  ok: false,
  error: "Liên kết đăng ký không hợp lệ, đã hết hạn hoặc đã được sử dụng.",
  link: { href: "/signup", label: "Đăng ký lại" },
};

describe("completeSignupAction", () => {
  it("creates the workspace, signs in there, sets the language of the country and opens the overview", async () => {
    const { email, token } = await newLink();
    await expect(submit(token)).rejects.toMatchObject({ digest: expect.stringContaining("/overview") });
    expect(state.cookies.get(LOCALE_COOKIE)).toBe("ja");
    const [user] = await db.select().from(schema.user).where(eq(schema.user.email, email));
    const [member] = await db.select().from(schema.memberships).where(eq(schema.memberships.userId, user!.id));
    const [session] = await db.select().from(schema.session).where(eq(schema.session.userId, user!.id));
    expect(member?.role).toBe("admin");
    expect(session?.activeTenantId).toBe(member?.tenantId);
  });

  it("sends the visitor to the login page when signing in fails after the account is made", async () => {
    const { email, token } = await newLink();
    vi.spyOn(auth.api, "signInEmail").mockRejectedValueOnce(new Error("session store down"));
    await expect(submit(token)).rejects.toMatchObject({ digest: expect.stringContaining("/login") });
    expect(state.cookies.get(LOCALE_COOKIE)).toBe("ja");
    expect(await db.select().from(schema.user).where(eq(schema.user.email, email))).toHaveLength(1);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(vi.mocked(logger.error).mock.calls)).not.toContain(email);
  });

  it("refuses a 9 character password on the field and leaves the link usable", async () => {
    const { email, token } = await newLink();
    expect(await submit(token, { password: "x".repeat(9) })).toMatchObject({
      ok: false,
      fieldErrors: { password: "Mật khẩu tối thiểu 10 ký tự" },
    });
    await expect(peekSignup(db, token)).resolves.toEqual({ email });
  });

  it("answers a used, an expired and an unknown link alike, with a way back to /signup", async () => {
    const used = await newLink();
    await db.update(schema.signupRequests).set({ usedAt: new Date() }).where(eq(schema.signupRequests.email, used.email));
    const expired = await newLink();
    await db
      .update(schema.signupRequests)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(schema.signupRequests.email, expired.email));
    for (const token of [used.token, expired.token, "nope"]) expect(await submit(token)).toEqual(INVALID);
  });

  it("is refused when sign-up is off", async () => {
    const { email, token } = await newLink();
    vi.stubEnv("APP_PUBLIC_SIGNUP", "");
    expect(await submit(token)).toEqual({ ok: false, error: "Không tìm thấy dữ liệu." });
    await expect(peekSignup(db, token)).resolves.toEqual({ email });
  });

  it("is refused in demo mode", async () => {
    const { email, token } = await newLink();
    vi.stubEnv("APP_DEMO_DEPLOYMENT", "1");
    expect(await submit(token)).toEqual({ ok: false, error: "Bản demo không hỗ trợ thao tác này." });
    await expect(peekSignup(db, token)).resolves.toEqual({ email });
  });
});
