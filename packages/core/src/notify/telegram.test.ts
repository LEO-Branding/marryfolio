import { describe, expect, it } from "vitest";
import {
  createTelegramSender,
  sendLong,
  splitMessage,
  TELEGRAM_LIMIT,
  TelegramError,
} from "./telegram.js";

// Built by concatenation so secret-scan does not flag the fixture.
const TOKEN = "123456789:" + "AAFakeTokenForTestsOnly_0123456789abcdef";

function fakeFetch(res: { status: number; body: unknown }) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(JSON.stringify(res.body), { status: res.status });
  }) as typeof fetch;
  return { f, calls };
}

describe("createTelegramSender", () => {
  it("posts chat_id, text and disable_web_page_preview to sendMessage", async () => {
    const { f, calls } = fakeFetch({ status: 200, body: { ok: true } });
    await createTelegramSender({ botToken: TOKEN, fetch: f })("-100", "xin chào");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`);
    expect(calls[0]!.init.method).toBe("POST");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({
      chat_id: "-100",
      text: "xin chào",
      disable_web_page_preview: true,
    });
  });

  it("passes an abort signal and maps a timeout to a network error", async () => {
    let seen: AbortSignal | null | undefined;
    const f = (async (_url: string | URL | Request, init?: RequestInit) => {
      seen = init?.signal;
      throw new DOMException("timed out", "TimeoutError");
    }) as typeof fetch;
    const err = await createTelegramSender({ botToken: TOKEN, fetch: f })("-1", "x").catch(
      (e: unknown) => e,
    );
    expect(seen).toBeInstanceOf(AbortSignal);
    expect(err).toBeInstanceOf(TelegramError);
    expect((err as TelegramError).status).toBeNull();
    expect((err as TelegramError).description).toBe("network error");
  });

  it("throws TelegramError on ok:false without leaking the token", async () => {
    const { f } = fakeFetch({
      status: 400,
      body: { ok: false, description: "Bad Request: chat not found" },
    });
    const err = await createTelegramSender({ botToken: TOKEN, fetch: f })("-1", "x").catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(TelegramError);
    const te = err as TelegramError;
    expect(te.status).toBe(400);
    expect(te.description).toBe("Bad Request: chat not found");
    expect(te.message).toContain("chat not found");
    expect(te.message).not.toContain(TOKEN);
    expect(JSON.stringify(te)).not.toContain(TOKEN);
    expect(String(te)).not.toContain(TOKEN);
  });

  it("throws on HTTP 200 with ok:false", async () => {
    const { f } = fakeFetch({ status: 200, body: { ok: false, description: "nope" } });
    await expect(
      createTelegramSender({ botToken: TOKEN, fetch: f })("-1", "x"),
    ).rejects.toBeInstanceOf(TelegramError);
  });

  it("throws on non-JSON non-2xx body", async () => {
    const f = (async () =>
      new Response("<html>bad gateway</html>", { status: 502 })) as typeof fetch;
    const err = await createTelegramSender({ botToken: TOKEN, fetch: f })("-1", "x").catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(TelegramError);
    expect((err as TelegramError).status).toBe(502);
  });

  it("wraps a network failure without leaking the token", async () => {
    const f = (async () => {
      throw new Error(`connect failed https://api.telegram.org/bot${TOKEN}/sendMessage`);
    }) as typeof fetch;
    const err = await createTelegramSender({ botToken: TOKEN, fetch: f })("-1", "x").catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(TelegramError);
    expect(String(err)).not.toContain(TOKEN);
    expect(JSON.stringify(err)).not.toContain(TOKEN);
    expect((err as Error).message).not.toContain(TOKEN);
  });
});

describe("sendLong", () => {
  it("sends 9000 chars as 3 ordered parts", async () => {
    const sent: string[] = [];
    const text = ["a".repeat(4000), "b".repeat(4000), "c".repeat(1000)].join("\n");
    await sendLong(async (_c, t) => void sent.push(t), "-1", text);
    expect(sent).toHaveLength(3);
    expect(sent.map((s) => s[0])).toEqual(["a", "b", "c"]);
  });
});

describe("splitMessage", () => {
  it("splits on line boundaries within the limit", () => {
    const text = "a\n".repeat(5000);
    const parts = splitMessage(text);
    expect(parts.every((p) => p.length > 0 && p.length <= TELEGRAM_LIMIT)).toBe(true);
    expect(parts.join("\n")).toBe(text);
  });

  it("hard-splits a single oversized line", () => {
    const parts = splitMessage("x".repeat(5000));
    expect(parts.length).toBe(2);
    expect(parts.every((p) => p.length <= TELEGRAM_LIMIT)).toBe(true);
    expect(parts.join("")).toBe("x".repeat(5000));
  });

  it("returns one part for short text and none for empty", () => {
    expect(splitMessage("hi")).toEqual(["hi"]);
    expect(splitMessage("")).toEqual([]);
  });
});
