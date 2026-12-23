import { describe, expect, it, vi } from "vitest";
import { mailDryRun, optionalMailDomain, requireMailDomain, requireMailer } from "./mail";
import { ConfigError } from "./config-error";

function thrown(fn: () => unknown): unknown {
  try {
    fn();
  } catch (e) {
    return e;
  }
  return undefined;
}

describe("requireMailDomain / optionalMailDomain", () => {
  it("throws a ConfigError naming APP_MAIL_DOMAIN when missing or blank", () => {
    for (const env of [{}, { APP_MAIL_DOMAIN: "" }]) {
      const e = thrown(() => requireMailDomain(env));
      expect(e).toBeInstanceOf(ConfigError);
      expect((e as ConfigError).variable).toBe("APP_MAIL_DOMAIN");
      expect(optionalMailDomain(env)).toBeNull();
    }
  });

  it("returns a valid lowercase hostname", () => {
    expect(requireMailDomain({ APP_MAIL_DOMAIN: "mail.example.test" })).toBe("mail.example.test");
    expect(optionalMailDomain({ APP_MAIL_DOMAIN: "example.test" })).toBe("example.test");
  });

  it("rejects a malformed value without echoing it", () => {
    for (const bad of ["Example.test", "nodot", "a b.test", "@example.test"]) {
      const e = thrown(() => optionalMailDomain({ APP_MAIL_DOMAIN: bad }));
      expect(e).toBeInstanceOf(ConfigError);
      expect((e as ConfigError).variable).toBe("APP_MAIL_DOMAIN");
      expect((e as Error).message).not.toContain(bad);
    }
  });
});

// Built by concatenation so the secret scanner does not flag a fixture.
const DUMMY_KEY = "re_" + "dummy";

describe("mailDryRun", () => {
  it("is on only for exactly 1", () => {
    expect(mailDryRun({ APP_MAIL_DRY_RUN: "1" })).toBe(true);
    for (const v of [undefined, "", "0", "true", " 1"]) {
      expect(mailDryRun({ APP_MAIL_DRY_RUN: v }), String(v)).toBe(false);
    }
    expect(mailDryRun({})).toBe(false);
  });

  it("is always on for a demo deployment, even with a key", async () => {
    expect(mailDryRun({ APP_DEMO_DEPLOYMENT: "1" })).toBe(true);
    expect(mailDryRun({ APP_DEMO_DEPLOYMENT: "0" })).toBe(false);
    expect(requireMailer({ RESEND_API_KEY: DUMMY_KEY, APP_DEMO_DEPLOYMENT: "1" }).mode).toBe("dry-run");
  });
});

describe("requireMailer", () => {
  it("throws ConfigError(RESEND_API_KEY) with neither a key nor dry-run", () => {
    for (const env of [
      {},
      { RESEND_API_KEY: "", APP_MAIL_DRY_RUN: "" },
      { APP_MAIL_DRY_RUN: "0" },
    ]) {
      const e = thrown(() => requireMailer(env));
      expect(e).toBeInstanceOf(ConfigError);
      expect((e as ConfigError).variable).toBe("RESEND_API_KEY");
    }
  });

  it("wires onUnknownEvent: a new Resend event is logged as a warning", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(JSON.stringify({ last_event: "brand_new" }), { status: 200 }),
      );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const m = requireMailer({ RESEND_API_KEY: DUMMY_KEY });
      await expect(m.getDelivery("em_1")).resolves.toBe("pending");
      expect(warn).toHaveBeenCalledWith('[mail] unknown Resend last_event "brand_new"');
      expect(JSON.stringify(warn.mock.calls)).not.toContain(DUMMY_KEY);
    } finally {
      fetchSpy.mockRestore();
      warn.mockRestore();
    }
  });

  it("returns a mailer for a key, and dry-run wins over a key", async () => {
    expect(typeof requireMailer({ RESEND_API_KEY: DUMMY_KEY }).send).toBe("function");
    const m = requireMailer({ RESEND_API_KEY: DUMMY_KEY, APP_MAIL_DRY_RUN: "1" });
    const sent = await m.send({
      from: "a@example.test",
      to: "b@example.test",
      subject: "s",
      text: "t",
      idempotencyKey: "k",
    } as Parameters<typeof m.send>[0]);
    expect(sent.providerId).toMatch(/^dryrun_/);
  });
});
