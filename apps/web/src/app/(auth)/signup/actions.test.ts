import { createHmac, randomUUID } from "node:crypto";
import { afterAll, beforeEach, afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  ip: "",
  locale: "vi",
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
  dispatch: undefined as undefined | (() => Promise<never>),
  refuse: false,
}));
vi.mock("@/lib/mail", async (orig) => {
  const actual = await orig<typeof import("@/lib/mail")>();
  const { MailError } = await import("@app/mail");
  const refusing = {
    ...actual.requireMailer({ APP_MAIL_DRY_RUN: "1" }),
    send: async () => Promise.reject(new MailError("permanent", "refused", 422)),
  };
  return { ...actual, requireMailer: () => (state.refuse ? refusing : actual.requireMailer()) };
});

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "cf-connecting-ip": state.ip }),
  cookies: async () => ({ get: () => ({ value: state.locale }) }),
}));
vi.mock("@/lib/server", async () => {
  const { testDb } = await import("@app/core/test");
  return {
    db: testDb(),
    env: { BETTER_AUTH_URL: "http://localhost:3000", BETTER_AUTH_SECRET: "s".repeat(32) },
    logger: state.logger,
  };
});
// Only delivery is replaced, and only where a test says so: queueing is the real one.
vi.mock("@app/core", async (orig) => {
  const actual = await orig<typeof import("@app/core")>();
  return {
    ...actual,
    dispatchNow: (...args: Parameters<typeof actual.dispatchNow>) =>
      state.dispatch ? state.dispatch() : actual.dispatchNow(...args),
  };
});

import { mailTemplates } from "@app/app-config";
import { SIGNUP_LIMITS } from "@app/core";
import { closeTestDb, testDb } from "@app/core/test";
import { eq, schema } from "@app/db";
import { clientKey } from "@/lib/rate-limit";
import { requestSignupAction } from "./actions";

const db = testDb();
const limits = { ...SIGNUP_LIMITS };
afterAll(closeTestDb);
beforeEach(() => {
  state.ip = `2001:db8:${randomUUID().slice(0, 4)}:${randomUUID().slice(0, 4)}::1`;
  state.locale = "vi";
  state.dispatch = undefined;
  state.refuse = false;
  state.logger.error.mockClear();
  state.logger.warn.mockClear();
  // Every run adds rows to the shared database; only the test about the site limit wants to reach it.
  SIGNUP_LIMITS.sitePerDay = Number.MAX_SAFE_INTEGER;
  vi.stubEnv("APP_PUBLIC_SIGNUP", "1");
  vi.stubEnv("APP_DEMO_DEPLOYMENT", "");
  vi.stubEnv("BETTER_AUTH_SECRET", "s".repeat(32));
  vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000");
  vi.stubEnv("LEGAL_SELLER_NAME", "Example Operator");
  vi.stubEnv("LEGAL_SELLER_ADDRESS", "1 Example Street");
  vi.stubEnv("LEGAL_SELLER_EMAIL", "operator@example.test");
  vi.stubEnv("LEGAL_EFFECTIVE_DATE", "2026-01-01");
  vi.stubEnv("APP_MAIL_DOMAIN", "mail.example.test");
  vi.stubEnv("APP_MAIL_DRY_RUN", "1");
  vi.stubEnv("RESEND_API_KEY", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  Object.assign(SIGNUP_LIMITS, limits);
});

const address = () => `${randomUUID()}@example.test`;
const submit = (email: string, terms: string | null = "on") => {
  const f = new FormData();
  f.append("email", email);
  if (terms !== null) f.append("terms", terms);
  return requestSignupAction(null, f);
};
const requestsFor = (email: string) =>
  db.select().from(schema.signupRequests).where(eq(schema.signupRequests.email, email));
const mailFor = (email: string) => db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.toAddress, email));
const logged = () => JSON.stringify(state.logger.error.mock.calls);

describe("requestSignupAction", () => {
  it("answers a known and an unknown address alike", async () => {
    const known = address();
    await db.insert(schema.user).values({ id: randomUUID(), name: "K", email: known, emailVerified: true });
    const unknown = address();
    const [a, b] = [await submit(known), await submit(unknown)];
    expect(a).toEqual({ ok: true, message: "Hãy kiểm tra hộp thư của bạn." });
    expect(b).toEqual(a);
    expect((await mailFor(known))[0]?.kind).toBe("core.signupExisting");
    expect((await mailFor(unknown))[0]?.kind).toBe("core.signup");
    expect((await requestsFor(unknown))[0]?.termsVersion).toBe("2026-01-01");
  });

  it("does not wait for delivery, and a failing delivery logs no address", async () => {
    state.dispatch = () => new Promise<never>(() => {});
    expect(await submit(address())).toMatchObject({ ok: true });
    const email = address();
    state.dispatch = () => Promise.reject(new Error("smtp down"));
    expect(await submit(email)).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(state.logger.error).toHaveBeenCalledTimes(1));
    const [row] = await mailFor(email);
    expect(state.logger.error).toHaveBeenCalledWith(
      { err: expect.anything(), emailOutboxId: row!.id },
      expect.any(String),
    );
    expect(logged()).not.toContain(email);
  });

  it("stores the keyed hash of the caller's address group", async () => {
    const email = address();
    await submit(email);
    const expected = createHmac("sha256", "s".repeat(32)).update(clientKey(state.ip)).digest("hex");
    expect((await requestsFor(email))[0]?.ipHash).toBe(expected);
  });

  it("answers the same and logs the outbox row when the provider refuses the mail", async () => {
    state.refuse = true;
    const email = address();
    expect(await submit(email)).toEqual({ ok: true, message: "Hãy kiểm tra hộp thư của bạn." });
    await vi.waitFor(() => expect(state.logger.error).toHaveBeenCalledTimes(1));
    const [row] = await mailFor(email);
    expect(state.logger.error).toHaveBeenCalledWith({ emailOutboxId: row!.id }, expect.any(String));
    expect(logged()).not.toContain(email);
  });

  it("asks for the terms checkbox", async () => {
    const email = address();
    expect(await submit(email, null)).toMatchObject({ ok: false, fieldErrors: { terms: expect.any(String) } });
    expect(await requestsFor(email)).toEqual([]);
  });

  it("is refused when sign-up is off", async () => {
    vi.stubEnv("APP_PUBLIC_SIGNUP", "");
    const email = address();
    expect(await submit(email)).toEqual({ ok: false, error: "Không tìm thấy dữ liệu." });
    expect(await requestsFor(email)).toEqual([]);
  });

  it("is refused in demo mode", async () => {
    vi.stubEnv("APP_DEMO_DEPLOYMENT", "1");
    const email = address();
    expect(await submit(email)).toEqual({ ok: false, error: "Bản demo không hỗ trợ thao tác này." });
    expect(await requestsFor(email)).toEqual([]);
  });

  it("keeps no request when the mail cannot be queued", async () => {
    vi.spyOn(mailTemplates, "send").mockRejectedValueOnce(new Error("queue down"));
    const email = address();
    expect(await submit(email)).toEqual({ ok: false, error: "Đã có lỗi, vui lòng thử lại." });
    expect(state.logger.error).toHaveBeenCalledTimes(1);
    expect(logged()).not.toContain(email);
    expect(logged()).not.toContain(state.ip);
    expect(await requestsFor(email)).toEqual([]);
  });

  it("logs one error line at the site limit", async () => {
    SIGNUP_LIMITS.sitePerDay = 0;
    const email = address();
    expect(await submit(email)).toEqual({ ok: false, error: "Có quá nhiều yêu cầu đăng ký. Vui lòng thử lại sau." });
    expect(state.logger.error).toHaveBeenCalledTimes(1);
    expect(logged()).not.toContain(email);
    expect(logged()).not.toContain(state.ip);
  });

  it("logs nothing at the IP limit", async () => {
    SIGNUP_LIMITS.ipPerHour = 0;
    expect(await submit(address())).toMatchObject({ ok: false, error: expect.stringContaining("quá nhiều") });
    expect(state.logger.error).not.toHaveBeenCalled();
  });
});
