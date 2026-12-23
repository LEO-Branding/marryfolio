import { describe, expect, it, vi } from "vitest";
import type { Db } from "@app/db";
import type { Logger } from "@app/shared/logger";
import { mailDepsFromEnv, mailerFromEnv } from "./mailer.js";

const KEY = "re_" + "test_secret_123";

describe("mailerFromEnv", () => {
  it("returns null with neither a key nor dry-run", () => {
    expect(mailerFromEnv({})).toBeNull();
    expect(mailerFromEnv({ RESEND_API_KEY: "" })).toBeNull();
  });

  it("dry-run wins over a key and sends nothing to the network", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const log = vi.fn();
    const m = mailerFromEnv({ RESEND_API_KEY: KEY, APP_MAIL_DRY_RUN: "1" }, log);
    expect(m).not.toBeNull();
    await m!.send({
      from: "A <a@mail.example.test>",
      replyTo: "a@example.test",
      to: "b@example.test",
      subject: "s",
      text: "t",
      html: "<p>t</p>",
      idempotencyKey: "k",
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(JSON.stringify(log.mock.calls)).not.toContain(KEY);
    fetchSpy.mockRestore();
  });

  it("a key alone builds the Resend mailer", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({ id: "x" }), { status: 200 }));
    const m = mailerFromEnv({ RESEND_API_KEY: KEY });
    await m!.send({
      from: "A <a@mail.example.test>",
      replyTo: "a@example.test",
      to: "b@example.test",
      subject: "s",
      text: "t",
      html: "<p>t</p>",
      idempotencyKey: "k",
    });
    expect(String(fetchSpy.mock.calls[0]?.[0])).toContain("/emails");
    fetchSpy.mockRestore();
  });

  it("wires onUnknownEvent: a new Resend event reaches the log", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(JSON.stringify({ last_event: "brand_new" }), { status: 200 }),
      );
    const log = vi.fn();
    try {
      const m = mailerFromEnv({ RESEND_API_KEY: KEY }, log);
      expect(m?.mode).toBe("live");
      await expect(m!.getDelivery("em_1")).resolves.toBe("pending");
      expect(log).toHaveBeenCalledWith('[mail] unknown Resend last_event "brand_new"');
      expect(JSON.stringify(log.mock.calls)).not.toContain(KEY);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("dry-run builds a mailer that says so", () => {
    expect(mailerFromEnv({ APP_MAIL_DRY_RUN: "1" }, () => undefined)?.mode).toBe("dry-run");
  });
});

describe("mailDepsFromEnv", () => {
  const db = {} as Db;
  const quiet = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) as unknown as Logger;

  it("nothing set: null", () => {
    expect(mailDepsFromEnv(db, quiet(), {})).toBeNull();
  });
  it("a key builds deps with a live mailer", () => {
    const deps = mailDepsFromEnv(db, quiet(), { RESEND_API_KEY: KEY });
    expect(deps?.mailer.mode).toBe("live");
    expect(deps?.db).toBe(db);
    expect(deps?.now()).toBeInstanceOf(Date);
  });
  it("dry-run builds deps with a dry-run mailer and logs once, noting an ignored key", () => {
    const log = quiet();
    const deps = mailDepsFromEnv(db, log, { APP_MAIL_DRY_RUN: "1", RESEND_API_KEY: KEY });
    expect(deps?.mailer.mode).toBe("dry-run");
    expect(log.info).toHaveBeenCalledWith(
      "[mail] APP_MAIL_DRY_RUN=1: nothing is sent (RESEND_API_KEY ignored)",
    );
    expect(JSON.stringify((log.info as ReturnType<typeof vi.fn>).mock.calls)).not.toContain(KEY);
  });
  it("a key the mailer refuses: null and one warning naming the variable, never the value", () => {
    const log = quiet();
    expect(mailDepsFromEnv(db, log, { RESEND_API_KEY: KEY + "\n" })).toBeNull();
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalledWith("[mail] RESEND_API_KEY rejected (auth:invalid-key)");
    expect(JSON.stringify((log.warn as ReturnType<typeof vi.fn>).mock.calls)).not.toContain(KEY);
  });
});
