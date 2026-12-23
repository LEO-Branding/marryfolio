import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import fixture from "./fixtures/resend-email.json" with { type: "json" };
import { createDryRunMailer, createResendMailer, MailError, type MailMessage } from "./mailer.js";

type Handler = (req: IncomingMessage, res: ServerResponse, body: string) => void;

const servers: Server[] = [];
async function serve(handler: Handler): Promise<string> {
  const s = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => handler(req, res, body));
  });
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
}
afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((s) => {
      s.closeAllConnections();
      return new Promise<void>((r) => s.close(() => r()));
    }),
  );
});

const KEY = "re_" + "test_secret_123";
const msg: MailMessage = {
  from: "App <app@example.com>",
  replyTo: "owner@example.com",
  to: "client@example.com",
  subject: "Gia han ten mien",
  text: "plain",
  html: "<p>html</p>",
  idempotencyKey: "reminder-1",
};
const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};
const mk = (baseUrl: string, extra: Record<string, unknown> = {}) =>
  createResendMailer({ apiKey: KEY, baseUrl, minIntervalMs: 0, ...extra });
async function failure(p: Promise<unknown>): Promise<MailError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(MailError);
    return e as MailError;
  }
  throw new Error("expected rejection");
}

describe("send", () => {
  it("send posts to /emails with bearer auth and Idempotency-Key", async () => {
    let seen: { req: IncomingMessage; body: string } | undefined;
    const url = await serve((req, res, body) => {
      seen = { req, body };
      json(res, 200, { id: "em_1" });
    });
    await expect(mk(url).send(msg)).resolves.toEqual({ providerId: "em_1" });
    expect(seen?.req.method).toBe("POST");
    expect(seen?.req.url).toBe("/emails");
    expect(seen?.req.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(seen?.req.headers["idempotency-key"]).toBe("reminder-1");
    expect(JSON.parse(seen?.body ?? "")).toEqual({
      from: msg.from,
      to: [msg.to],
      reply_to: msg.replyTo,
      subject: msg.subject,
      text: msg.text,
      html: msg.html,
    });
  });

  it("send includes cc only when non-empty", async () => {
    const bodies: unknown[] = [];
    const url = await serve((_req, res, body) => {
      bodies.push(JSON.parse(body));
      json(res, 200, { id: "em_1" });
    });
    await mk(url).send({ ...msg, cc: ["a@example.com", "b@example.com"] });
    await mk(url).send({ ...msg, cc: [] });
    expect(bodies[0]).toMatchObject({ cc: ["a@example.com", "b@example.com"] });
    expect(bodies[1]).not.toHaveProperty("cc");
  });

  const cases: Array<[string, number | "timeout" | "noid", MailError["kind"], number | null]> = [
    ["401", 401, "auth", 401],
    ["403", 403, "auth", 403],
    ["400", 400, "permanent", 400],
    ["409", 409, "permanent", 409],
    ["422", 422, "permanent", 422],
    ["429", 429, "transient", 429],
    ["500", 500, "transient", 500],
    ["503", 503, "transient", 503],
    ["302", 302, "transient", 302],
    ["timeout", "timeout", "transient", null],
    ["200 without id", "noid", "transient", 200],
  ];
  for (const [name, mode, kind, status] of cases) {
    it(`classifies ${name} as ${kind}, and the error never contains the api key`, async () => {
      const url = await serve((req, res, body) => {
        if (mode === "timeout") return; // never answers
        // Echo everything back: a leaky implementation would copy it into the message.
        const echo = { message: `bad ${req.headers.authorization} ${body}` };
        if (mode === "noid") return json(res, 200, echo);
        json(res, mode, echo);
      });
      // Only the timeout case may use a tight budget: under CI load a 50 ms budget
      // also fires for real responses and turns every case into "transient".
      const timeoutMs = mode === "timeout" ? 50 : 5000;
      const err = await failure(mk(url, { timeoutMs }).send(msg));
      expect(err.kind).toBe(kind);
      expect(err.status).toBe(status);
      expect(err.message).not.toContain(KEY);
      expect(String(err)).not.toContain(KEY);
      expect(err.message).not.toContain(msg.to);
    });
  }

  it("a 2xx with an unparsable JSON body is transient", async () => {
    const url = await serve((_q, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end("{not json");
    });
    const err = await failure(mk(url).send(msg));
    expect(err.kind).toBe("transient");
    expect(String(err)).not.toContain(KEY);
  });

  it("network failure is transient and does not leak the fetch error", async () => {
    const leaky = vi.fn().mockRejectedValue(new Error(`boom ${KEY}`));
    const err = await failure(mk("http://x.invalid", { fetch: leaky }).send(msg));
    expect(err.kind).toBe("transient");
    expect(err.status).toBeNull();
    expect(String(err)).not.toContain(KEY);
    expect(String(err)).not.toContain("boom");
  });

  it("keeps the thrown error's name and code, never its message", async () => {
    const thrown = Object.assign(new TypeError(`fetch failed ${KEY} to=${msg.to}`), {
      cause: { code: "ECONNREFUSED", message: `connect ${KEY}` },
    });
    const err = await failure(
      mk("http://x.invalid", { fetch: vi.fn().mockRejectedValue(thrown) }).send(msg),
    );
    expect(err.detail).toBe("TypeError/ECONNREFUSED");
    expect(err.message).toBe("Resend request failed: network (TypeError/ECONNREFUSED)");
    expect(String(err)).not.toContain(KEY);
    expect(String(err)).not.toContain(msg.to);
  });

  it("drops a name or code that is not identifier-shaped", async () => {
    const odd = Object.assign(new Error("x"), { name: `Bad name ${KEY}`, code: "a b" });
    const err = await failure(
      mk("http://x.invalid", { fetch: vi.fn().mockRejectedValue(odd) }).send(msg),
    );
    expect(err.detail).toBe("unknown");
    expect(String(err)).not.toContain(KEY);
  });

  it("a malformed 2xx body names the parse error", async () => {
    const url = await serve((_q, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end("{not json");
    });
    expect((await failure(mk(url).send(msg))).detail).toBe("SyntaxError");
  });
});

describe("createResendMailer key check", () => {
  it.each([
    ["a trailing newline", KEY + "\n"],
    ["a carriage return", KEY + "\r"],
    ["an inner space", "re_ " + "abc"],
    ["a tab", "\t" + KEY],
    ["a control character", KEY + "\u0000"],
    ["an empty key", ""],
  ])("refuses %s at construction with an auth MailError that never echoes the key", (_n, key) => {
    let err: unknown;
    try {
      createResendMailer({ apiKey: key });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(MailError);
    expect((err as MailError).kind).toBe("auth");
    expect((err as MailError).detail).toBe("invalid-key");
    expect(String(err)).not.toContain(KEY);
  });

  it("a clean key builds a live mailer; the dry-run mailer says so", () => {
    expect(createResendMailer({ apiKey: KEY }).mode).toBe("live");
    expect(createDryRunMailer({ log: () => undefined }).mode).toBe("dry-run");
  });
});

describe("getDelivery", () => {
  const events: Array<[string, string]> = [
    ["delivered", "delivered"],
    ["opened", "delivered"],
    ["clicked", "delivered"],
    ["bounced", "bounced"],
    ["suppressed", "bounced"],
    ["complained", "complained"],
    ["failed", "failed"],
    ["canceled", "failed"],
    ["sent", "pending"],
    ["queued", "pending"],
    ["scheduled", "pending"],
    ["delivery_delayed", "pending"],
    ["received", "pending"],
  ];
  it("maps every last_event and requests GET /emails/{id}", async () => {
    let current = "";
    let path = "";
    const url = await serve((req, res) => {
      path = req.url ?? "";
      json(res, 200, { ...fixture, last_event: current });
    });
    const unknown = vi.fn();
    const mailer = mk(url, { onUnknownEvent: unknown });
    for (const [event, state] of events) {
      current = event;
      await expect(mailer.getDelivery("em_9")).resolves.toBe(state);
    }
    expect(path).toBe("/emails/em_9");
    expect(unknown).not.toHaveBeenCalled();
  });

  it("falls back to pending and reports an unknown event", async () => {
    const url = await serve((_q, res) => json(res, 200, { ...fixture, last_event: "weird" }));
    const unknown = vi.fn();
    await expect(mk(url, { onUnknownEvent: unknown }).getDelivery("em_9")).resolves.toBe("pending");
    expect(unknown).toHaveBeenCalledWith("weird");
  });

  it("ignores a throwing onUnknownEvent and still returns pending", async () => {
    const url = await serve((_q, res) => json(res, 200, { ...fixture, last_event: "weird" }));
    const mailer = mk(url, {
      onUnknownEvent: () => {
        throw new Error("observer broke");
      },
    });
    await expect(mailer.getDelivery("em_9")).resolves.toBe("pending");
  });

  it("a getDelivery timeout is transient with null status", async () => {
    const url = await serve(() => {
      // never answers
    });
    const err = await failure(mk(url, { timeoutMs: 50 }).getDelivery("em_9"));
    expect(err.kind).toBe("transient");
    expect(err.status).toBeNull();
  });

  it("treats a missing last_event as transient", async () => {
    const url = await serve((_q, res) => json(res, 200, { id: "x" }));
    expect((await failure(mk(url).getDelivery("em_9"))).kind).toBe("transient");
  });

  it("classifies 404 as permanent", async () => {
    const url = await serve((_q, res) => json(res, 404, {}));
    expect((await failure(mk(url).getDelivery("em_9"))).kind).toBe("permanent");
  });
});

describe("spacing", () => {
  // Fake clock + fake fetch: no TCP connect time or scheduler jitter in the measurement.
  afterEach(() => {
    vi.useRealTimers();
  });

  it("spaces and serialises send and getDelivery with the default 600 ms interval", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
    const events: Array<{ what: string; at: number }> = [];
    const fakeFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      const what = init?.method === "POST" ? "send" : "get";
      events.push({ what: `start-${what}`, at: Date.now() });
      await new Promise<void>((r) => setTimeout(r, 100));
      events.push({ what: `end-${what}`, at: Date.now() });
      const body = what === "send" ? { id: "em_1" } : { ...fixture, last_event: "delivered" };
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof fetch;
    const mailer = createResendMailer({ apiKey: KEY, fetch: fakeFetch });

    const all = Promise.all([mailer.send(msg), mailer.send(msg), mailer.getDelivery("em_1")]);
    await vi.advanceTimersByTimeAsync(5_000);
    await all;

    expect(events.map((e) => e.what)).toEqual([
      "start-send",
      "end-send",
      "start-send",
      "end-send",
      "start-get",
      "end-get",
    ]);
    const starts = events.filter((e) => e.what.startsWith("start")).map((e) => e.at);
    expect(starts[1]! - starts[0]!).toBeGreaterThanOrEqual(600);
    expect(starts[2]! - starts[1]!).toBeGreaterThanOrEqual(600);
  });
});

describe("dry-run mailer", () => {
  it("keeps the log on one line when a field contains a newline", async () => {
    const lines: string[] = [];
    const mailer = createDryRunMailer({ log: (l) => lines.push(l) });
    await mailer.send({ ...msg, subject: 'hi\n[mail:dry-run] to="evil@example.com"' });
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toContain("\n");
  });

  it("logs to and subject only, returns dryrun_ ids and delivered", async () => {
    const lines: string[] = [];
    const mailer = createDryRunMailer({ log: (l) => lines.push(l) });
    const { providerId } = await mailer.send(msg);
    expect(providerId.startsWith("dryrun_")).toBe(true);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(JSON.stringify(msg.to));
    expect(lines[0]).toContain(JSON.stringify(msg.subject));
    expect(lines[0]).not.toContain(msg.text);
    expect(lines[0]).not.toContain(msg.html);
    await expect(mailer.getDelivery(providerId)).resolves.toBe("delivered");
  });
});
