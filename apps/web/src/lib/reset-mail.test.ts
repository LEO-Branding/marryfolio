import { describe, expect, it, vi } from "vitest";
import { sendResetMail, type ResetMailDeps } from "./reset-mail";

type SendInput = { key: string; to: string; vars: Record<string, string>; dedupeKey?: string; tenantId: string | null; mailDomain: string; locale?: string };

function makeDeps(over: Partial<ResetMailDeps> = {}) {
  const seen = new Set<string>();
  const sent: SendInput[] = [];
  const send = vi.fn(async (_tx: unknown, m: SendInput) => {
    sent.push(m);
    // Mirrors the outbox: a repeated dedupe key enqueues nothing.
    if (m.dedupeKey !== undefined) {
      if (seen.has(m.dedupeKey)) return null;
      seen.add(m.dedupeKey);
    }
    return { id: `mail-${sent.length}` };
  });
  const dispatch = vi.fn(async () => undefined);
  const log = { error: vi.fn(), warn: vi.fn() };
  const deps = {
    db: {} as ResetMailDeps["db"],
    templates: { send } as unknown as ResetMailDeps["templates"],
    mailDomain: "mail.example.test",
    appName: "Test App",
    log,
    dispatch,
    now: () => new Date("2026-10-20T09:30:00Z"),
    locale: async () => "vi" as const,
    ...over,
  } satisfies ResetMailDeps;
  return { deps, send, sent, dispatch, log };
}

describe("sendResetMail", () => {
  it("goes out in the requester's locale", async () => {
    const { deps, sent } = makeDeps({ locale: async () => "ja" });
    await sendResetMail(deps, { email: "a@example.com", url: "https://app.test/r" });
    expect(sent[0]).toMatchObject({ key: "core.resetPassword", locale: "ja" });
  });

  it("a failed locale lookup is logged and the mail still goes out, in vi", async () => {
    const { deps, sent, log } = makeDeps({
      locale: async () => {
        throw new Error("no request scope");
      },
    });
    await sendResetMail(deps, { email: "a@example.com", url: "https://app.test/r" });
    expect(sent[0]).toMatchObject({ locale: "vi" });
    expect(log.error).toHaveBeenCalledWith(expect.anything(), "reset mail locale lookup failed");
  });

  it("enqueues core.resetPassword with the url", async () => {
    const { deps, sent, dispatch } = makeDeps();
    await sendResetMail(deps, { email: "A@Example.com", url: "https://app.test/api/auth/reset-password/tok" });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      key: "core.resetPassword",
      tenantId: null,
      to: "A@Example.com",
      mailDomain: "mail.example.test",
      dedupeKey: "reset:a@example.com:2026-10-20T09:30",
      vars: { appName: "Test App", resetUrl: "https://app.test/api/auth/reset-password/tok" },
    });
    expect(dispatch).toHaveBeenCalledWith("mail-1");
  });

  it("does not await dispatch", async () => {
    const { deps } = makeDeps({ dispatch: () => new Promise(() => undefined) });
    await expect(sendResetMail(deps, { email: "a@example.com", url: "u" })).resolves.toBeUndefined();
  });

  it("logs a dispatch failure instead of throwing", async () => {
    const { deps, log } = makeDeps({ dispatch: () => Promise.reject(new Error("boom")) });
    await sendResetMail(deps, { email: "a@example.com", url: "u" });
    await new Promise((r) => setImmediate(r));
    expect(log.error).toHaveBeenCalled();
  });

  it("does not throw when enqueue fails", async () => {
    const templates = { send: vi.fn().mockRejectedValue(new Error("db down")) };
    const { deps, dispatch, log } = makeDeps({ templates: templates as unknown as ResetMailDeps["templates"] });
    await expect(sendResetMail(deps, { email: "a@example.com", url: "u" })).resolves.toBeUndefined();
    expect(dispatch).not.toHaveBeenCalled();
    expect(log.error).toHaveBeenCalled();
  });

  it("same email twice within a 15-minute bucket enqueues once", async () => {
    const { deps, dispatch } = makeDeps();
    await sendResetMail(deps, { email: "a@example.com", url: "u1" });
    await sendResetMail({ ...deps, now: () => new Date("2026-10-20T09:44:59Z") }, { email: "A@EXAMPLE.com", url: "u2" });
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it("enqueues again once the next 15-minute bucket starts", async () => {
    const { deps, dispatch, sent } = makeDeps();
    await sendResetMail(deps, { email: "a@example.com", url: "u1" });
    await sendResetMail({ ...deps, now: () => new Date("2026-10-20T09:45:00Z") }, { email: "a@example.com", url: "u2" });
    expect(dispatch).toHaveBeenCalledTimes(2);
    expect(sent.map((m) => m.dedupeKey)).toEqual([
      "reset:a@example.com:2026-10-20T09:30",
      "reset:a@example.com:2026-10-20T09:45",
    ]);
  });
});
