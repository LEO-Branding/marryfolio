import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  ctx: undefined as unknown,
  cookie: undefined as string | undefined,
  /** The provider refuses every mail for good. */
  refuse: false,
  /** The provider cannot be reached: the row stays queued. */
  unreachable: false,
  /** The provider rejects the key, which makes dispatchNow throw. */
  badKey: false,
}));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => (state.cookie === undefined ? undefined : { value: state.cookie }) }),
}));
vi.mock("@/lib/server", async () => {
  const { testDb } = await import("@app/core/test");
  return {
    db: testDb(),
    env: { BETTER_AUTH_URL: "http://localhost:3000" },
    logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
  };
});
vi.mock("@/lib/mail", async (orig) => {
  const actual = await orig<typeof import("@/lib/mail")>();
  const { MailError } = await import("@app/mail");
  const refusing = {
    ...actual.requireMailer({ APP_MAIL_DRY_RUN: "1" }),
    send: async () => Promise.reject(new MailError("permanent", "refused", 422)),
  };
  const failing = (err: unknown) => ({ ...refusing, send: async () => Promise.reject(err) });
  return {
    ...actual,
    requireMailer: () => {
      if (state.refuse) return refusing;
      if (state.unreachable) return failing(new MailError("transient", "unreachable", 503));
      if (state.badKey) return failing(new MailError("auth", "bad key", 401));
      return actual.requireMailer();
    },
  };
});
vi.mock("@/lib/admin-guard", () => ({ requirePlatformAdmin: vi.fn() }));
vi.mock("@/lib/context", () => ({ getContext: async () => state.ctx }));

import { mailTemplates, policy } from "@app/app-config";
import type { TenantContext } from "@app/core";
import { closeTestDb, makeTenantCtx, testDb } from "@app/core/test";
import { eq, schema } from "@app/db";
import { createInviteAction } from "./actions";

const db = testDb();
afterAll(closeTestDb);
let admin: TenantContext;
beforeEach(async () => {
  admin = await makeTenantCtx(db, policy, "admin");
  state.ctx = admin;
  state.cookie = "vi";
  state.refuse = false;
  state.unreachable = false;
  state.badKey = false;
  vi.stubEnv("APP_PUBLIC_SIGNUP", "1");
  vi.stubEnv("APP_MAIL_DOMAIN", "mail.example.test");
  vi.stubEnv("APP_MAIL_DRY_RUN", "1");
  vi.stubEnv("APP_DEMO_DEPLOYMENT", "");
  vi.stubEnv("RESEND_API_KEY", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const invite = (address = `${randomUUID()}@example.test`) => {
  const f = new FormData();
  f.append("email", address);
  f.append("role", "member");
  return createInviteAction(null, f);
};
const invitesOfTenant = () => db.select().from(schema.invites).where(eq(schema.invites.tenantId, admin.tenantId));
const mailOfTenant = () => db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.tenantId, admin.tenantId));

describe("createInviteAction with public sign-up on", () => {
  it("mails the link and never returns it", async () => {
    await db
      .update(schema.tenants)
      .set({ settings: { core: { mailFromName: "Your Bank" } } })
      .where(eq(schema.tenants.id, admin.tenantId));
    const address = `${randomUUID()}@example.test`;
    const result = await invite(address.toUpperCase());
    expect(result).toEqual({ ok: true, message: "", notice: `Đã gửi lời mời đến ${address}.` });
    expect(JSON.stringify(result)).not.toContain("/invite/");
    expect(await invitesOfTenant()).toHaveLength(1);
    const mail = await mailOfTenant();
    expect(mail).toHaveLength(1);
    expect(mail[0]?.fromHeader).toBe('"Marryfolio" <no-reply@mail.example.test>');
  });

  it("does not say the invite was sent when the provider refuses it", async () => {
    state.refuse = true;
    const address = `${randomUUID()}@example.test`;
    expect(await invite(address)).toEqual({
      ok: true,
      message: "",
      notice: `Không gửi được email mời tới ${address}. Hãy kiểm tra lại địa chỉ rồi mời lại.`,
      noticeTone: "destructive",
    });
  });

  it.each(["unreachable", "badKey"] as const)(
    "says the mail is waiting, not sent, when the send does not go through (%s)",
    async (fault) => {
      state[fault] = true;
      const address = `${randomUUID()}@example.test`;
      expect(await invite(address)).toEqual({
        ok: true,
        message: "",
        notice: `Lời mời đến ${address} đã được tạo nhưng email chưa gửi đi, đang chờ gửi lại.`,
        noticeTone: "warning",
      });
      expect((await mailOfTenant())[0]?.status).not.toBe("sent");
    },
  );

  it("says so in Japanese", async () => {
    state.cookie = "ja";
    const result = await invite();
    expect(result).toMatchObject({ ok: true, notice: expect.stringContaining("招待を送信しました") });
  });

  it("keeps no invite when the mail cannot be queued", async () => {
    vi.spyOn(mailTemplates, "send").mockRejectedValueOnce(new Error("queue down"));
    expect(await invite()).toEqual({ ok: false, error: "Đã có lỗi, vui lòng thử lại." });
    expect(await invitesOfTenant()).toEqual([]);
  });

  it("keeps no invite when mail is not configured", async () => {
    vi.stubEnv("APP_MAIL_DRY_RUN", "");
    expect(await invite()).toMatchObject({ ok: false });
    expect(await invitesOfTenant()).toEqual([]);
  });

  it("refuses the 11th invite of the day", async () => {
    for (let i = 0; i < 10; i++) expect(await invite()).toMatchObject({ ok: true });
    expect(await invite()).toEqual({
      ok: false,
      error: "Tổ chức đã đạt giới hạn lời mời trong 24 giờ. Vui lòng thử lại sau.",
    });
    expect(await invitesOfTenant()).toHaveLength(10);
  });
});

describe("createInviteAction with public sign-up off", () => {
  beforeEach(() => {
    vi.stubEnv("APP_PUBLIC_SIGNUP", "");
  });

  it("returns the link, without a daily limit", async () => {
    for (let i = 0; i < 10; i++) await invite();
    expect(await invite()).toEqual({
      ok: true,
      message: expect.stringMatching(/^http:\/\/localhost:3000\/invite\/[A-Za-z0-9_-]{43}$/),
    });
  });

  it("shows the link and asks to send it by hand when the provider refuses the mail", async () => {
    state.refuse = true;
    expect(await invite()).toEqual({
      ok: true,
      message: expect.stringContaining("/invite/"),
      notice: "Không gửi được email — hãy gửi đường dẫn thủ công.",
    });
  });

  it("still returns just the link when the send does not go through", async () => {
    state.unreachable = true;
    expect(await invite()).toEqual({ ok: true, message: expect.stringContaining("/invite/") });
  });

  it("keeps the invite and shows the link when the mail cannot be queued", async () => {
    vi.spyOn(mailTemplates, "send").mockRejectedValueOnce(new Error("queue down"));
    expect(await invite()).toMatchObject({ ok: true, message: expect.stringContaining("/invite/") });
    expect(await invitesOfTenant()).toHaveLength(1);
  });
});
