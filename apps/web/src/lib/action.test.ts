import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const logError = vi.fn();
vi.mock("@/lib/server", () => ({ db: { tag: "db" }, logger: { error: (...a: unknown[]) => logError(...a) } }));
const requirePlatformAdmin = vi.fn(async () => ({ userId: "admin1" }));
vi.mock("@/lib/admin-guard", () => ({ requirePlatformAdmin: () => requirePlatformAdmin() }));
const asPlatformActor = vi.fn();
vi.mock("@app/core", async (orig) => ({
  ...(await orig<typeof import("@app/core")>()),
  asPlatformActor: (...a: unknown[]) => asPlatformActor(...a),
}));
const ctx = { db: {}, tenantId: "t", userId: "u", role: "admin", userName: "A" };
vi.mock("@/lib/context", () => ({ getContext: vi.fn(async () => ctx) }));
const locale = vi.hoisted(() => ({ app: "vi" as "vi" | "ja", request: "vi" as "vi" | "ja", appCalls: 0, appFails: false }));
vi.mock("@/lib/app-locale", () => ({
  appLocale: async () => {
    locale.appCalls++;
    if (locale.appFails) throw new Error("db down");
    return locale.app;
  },
  requestLocale: async () => locale.request,
}));

import { redirect } from "next/navigation";
import { ForbiddenError, ValidationError } from "@app/core";
import { runAction, runPlatformAction, runPublicAction } from "./action";

const schema = z.object({
  name: z.string().trim().min(1, "Nhập tên"),
  qty: z.coerce.number().int().min(1, "Tối thiểu 1"),
});
const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};

beforeEach(() => {
  logError.mockClear();
  locale.app = "vi";
  locale.request = "vi";
  locale.appCalls = 0;
  locale.appFails = false;
});

describe("locale", () => {
  it("runAction answers in the workspace locale, translating errors.fields keys and keeping other messages", async () => {
    locale.app = "ja";
    const keyed = z.object({ name: z.string().trim().min(1, "personNameRequired"), qty: z.string().min(1, "Nhập số") });
    expect(await runAction(keyed, form({ name: " ", qty: "" }), vi.fn())).toEqual({
      ok: false,
      error: "入力内容をご確認ください。",
      fieldErrors: { name: "お名前を入力してください", qty: "Nhập số" },
    });
    const forbidden = await runAction(schema, form({ name: "a", qty: "1" }), async () => {
      throw new ForbiddenError();
    });
    expect(forbidden).toEqual({ ok: false, error: "この操作を行う権限がありません。" });
  });

  it("runPublicAction and runPlatformAction use the request locale", async () => {
    locale.request = "ja";
    const boom = async () => {
      throw new Error("x");
    };
    expect(await runPublicAction(schema, form({ name: "a", qty: "1" }), boom)).toEqual({
      ok: false,
      error: "エラーが発生しました。もう一度お試しください。",
    });
    asPlatformActor.mockResolvedValue({ userId: "admin1" });
    expect(await runPlatformAction(schema, form({ name: "a", qty: "1" }), boom)).toEqual({
      ok: false,
      error: "エラーが発生しました。もう一度お試しください。",
    });
  });

  it("a successful action never looks up the workspace locale", async () => {
    expect(await runAction(schema, form({ name: "a", qty: "1" }), async () => "ok")).toEqual({ ok: true, message: "ok" });
    expect(locale.appCalls).toBe(0);
  });

  it("a failing locale lookup still yields an error state, in the request locale, and is logged", async () => {
    locale.appFails = true;
    locale.request = "ja";
    const r = await runAction(schema, form({ name: "a", qty: "1" }), async () => {
      throw new ForbiddenError();
    });
    expect(r).toEqual({ ok: false, error: "この操作を行う権限がありません。" });
    expect(logError).toHaveBeenCalledWith(expect.anything(), "action locale lookup failed");
  });

  it("names unknown mail placeholders in the locale", async () => {
    locale.app = "ja";
    const fn = vi.fn().mockRejectedValue(new ValidationError([{ path: "body", message: "unknown placeholder: foo" }]));
    const r = await runAction(schema, form({ name: "a", qty: "1" }), fn);
    expect(r).toMatchObject({ fieldErrors: { body: "使用できない変数があります：{{foo}}" } });
  });
});

describe("runAction", () => {
  it("returns fieldErrors keyed by field, first message each", async () => {
    const fn = vi.fn();
    const r = await runAction(schema, form({ name: " ", qty: "0" }), fn);
    expect(r).toEqual({
      ok: false,
      error: "Vui lòng kiểm tra lại các trường.",
      fieldErrors: { name: "Nhập tên", qty: "Tối thiểu 1" },
    });
    expect(fn).not.toHaveBeenCalled();
  });

  it("maps a domain ValidationError to field errors keyed by the first path segment", async () => {
    const fn = vi.fn().mockRejectedValue(
      new ValidationError([{ path: "mailReplyTo", message: "x" }, { path: "mailReplyTo.0", message: "y" }]),
    );
    const r = await runAction(schema, form({ name: "a", qty: "1" }), fn);
    expect(r).toEqual({
      ok: false,
      error: "Vui lòng kiểm tra lại các trường.",
      fieldErrors: { mailReplyTo: "Giá trị không hợp lệ." },
    });
  });

  it("calls fn with parsed input and ctx, returns message", async () => {
    const fn = vi.fn(async () => "Đã lưu");
    const r = await runAction(schema, form({ name: " An ", qty: "3" }), fn);
    expect(fn).toHaveBeenCalledWith({ name: "An", qty: 3 }, ctx);
    expect(r).toEqual({ ok: true, message: "Đã lưu" });
  });

  it("returns ok without message when fn returns nothing", async () => {
    expect(await runAction(schema, form({ name: "a", qty: "1" }), async () => {})).toEqual({ ok: true });
  });

  it("maps domain errors to Vietnamese", async () => {
    const r = await runAction(schema, form({ name: "a", qty: "1" }), async () => {
      throw new ForbiddenError();
    });
    expect(r).toEqual({ ok: false, error: "Bạn không có quyền thực hiện thao tác này." });
  });

  it("never leaks unknown error text", async () => {
    const r = await runAction(schema, form({ name: "a", qty: "1" }), async () => {
      throw new Error("select * from secrets");
    });
    expect(r).toEqual({ ok: false, error: "Đã có lỗi, vui lòng thử lại." });
    expect(JSON.stringify(r)).not.toContain("select");
  });

  it("rethrows Next redirect", async () => {
    await expect(
      runAction(schema, form({ name: "a", qty: "1" }), async () => redirect("/overview")),
    ).rejects.toMatchObject({ digest: expect.stringContaining("NEXT_REDIRECT") });
  });
});

describe("runPublicAction", () => {
  it("does not need a session", async () => {
    const r = await runPublicAction(schema, form({ name: "a", qty: "1" }), async (i) => `ok ${i.name}`);
    expect(r).toEqual({ ok: true, message: "ok a" });
  });
});

describe("runAction with a secret field", () => {
  it("never puts the submitted secret into the returned state, on validation errors or success", async () => {
    const secret = "s3cr3t-" + "field-value";
    const secretSchema = z.object({
      name: z.string().trim().min(1, "Nhập tên"),
      apiToken: z.string().min(1),
    });
    const bad = await runAction(secretSchema, form({ name: " ", apiToken: secret }), vi.fn());
    const good = await runAction(
      secretSchema,
      form({ name: "x", apiToken: secret }),
      async () => "Đã thêm",
    );
    const boom = await runAction(
      secretSchema,
      form({ name: "x", apiToken: secret }),
      async () => {
        throw new Error(`insert failed, params: ${secret}`);
      },
    );
    for (const state of [bad, good, boom]) expect(JSON.stringify(state)).not.toContain(secret);
  });
});

describe("runPlatformAction", () => {
  beforeEach(() => {
    requirePlatformAdmin.mockClear();
    asPlatformActor.mockReset();
  });

  it("guards first, builds the actor from the session user id and passes it on", async () => {
    const actor = { userId: "admin1", __platform: true };
    asPlatformActor.mockResolvedValue(actor);
    const fn = vi.fn().mockResolvedValue("ok");
    const r = await runPlatformAction(schema, form({ name: "a", qty: "1" }), fn);
    expect(r).toEqual({ ok: true, message: "ok" });
    expect(asPlatformActor).toHaveBeenCalledWith({ tag: "db" }, "admin1");
    expect(fn).toHaveBeenCalledWith({ name: "a", qty: 1 }, actor);
  });

  it("turns a revoked admin into an error state and never runs the action", async () => {
    asPlatformActor.mockRejectedValue(new ForbiddenError("not_platform_admin"));
    const fn = vi.fn();
    const r = await runPlatformAction(schema, form({ name: "a", qty: "1" }), fn);
    expect(r).toMatchObject({ ok: false });
    expect(fn).not.toHaveBeenCalled();
  });

  it("lets the guard redirect escape", async () => {
    requirePlatformAdmin.mockRejectedValueOnce(new Error("REDIRECT"));
    await expect(runPlatformAction(schema, form({}), vi.fn())).rejects.toThrow("REDIRECT");
  });
});
