import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ sql: vi.fn(async () => [{ "?column?": 1 }]) }));

vi.mock("@/lib/server", () => ({
  env: { APP_VERSION: "t", GIT_SHA: "abc" },
  logger: { error: vi.fn() },
  sql: mocks.sql,
}));

import { GET } from "./route";

const KEYS = ["APP_ENV", "APP_MAIL_DOMAIN", "APP_MAIL_DRY_RUN", "RESEND_API_KEY"] as const;

describe("GET /api/health", () => {
  const saved: Record<string, string | undefined> = {};
  beforeEach(() => {
    for (const k of KEYS) {
      saved[k] = process.env[k];
      delete process.env[k];
    }
    mocks.sql.mockResolvedValue([{ "?column?": 1 }]);
  });
  afterEach(() => {
    for (const k of KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  it("production with missing mail config is 503", async () => {
    process.env.APP_ENV = "production";
    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ db: true, mail: "unconfigured", status: "degraded" });
  });

  it("non-production with missing mail config is 200 unconfigured", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ mail: "unconfigured", status: "ok" });
  });

  it("production with mail configured is 200 ok", async () => {
    process.env.APP_ENV = "production";
    process.env.APP_MAIL_DOMAIN = "mail.example.com";
    process.env.RESEND_API_KEY = "re_test";
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ mail: "ok", status: "ok" });
  });

  it("dry-run counts as configured; a malformed domain does not", async () => {
    process.env.APP_ENV = "production";
    process.env.APP_MAIL_DOMAIN = "mail.example.com";
    process.env.APP_MAIL_DRY_RUN = "1";
    expect((await GET()).status).toBe(200);
    process.env.APP_MAIL_DOMAIN = "Not A Domain";
    expect((await GET()).status).toBe(503);
  });

  it("db down is 503 regardless of mail", async () => {
    mocks.sql.mockRejectedValue(new Error("down"));
    expect((await GET()).status).toBe(503);
  });
});
