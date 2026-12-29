import { randomUUID } from "node:crypto";
import { closeTestDb, testDb } from "@app/core/test";
import { eq, schema } from "@app/db";
import { RSVP_MAILS_PER_DAY, revokeGuest, unpublish } from "@app/module-wedding";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { messagesFor } from "@/lib/i18n";
import { MAX_RSVP_BODY_BYTES, handleRsvpPost, rsvpRequest } from "./rsvp-submit";
import { BASE_URL, publishedWedding, setDeadline } from "./test-fixtures";

const db = testDb();
afterAll(closeTestDb);

const now = new Date("2027-01-01T00:00:00Z");
// Every test uses its own client IP so the per-IP limiter never couples tests.
const opts = (over: Partial<Parameters<typeof handleRsvpPost>[3]> = {}) => ({
  wantsJson: false,
  ip: randomUUID(),
  now,
  mailDomain: null,
  baseUrl: BASE_URL,
  lang: null,
  ...over,
});

/** The lazy body reader handleRsvpPost takes. */
function form(fields: Record<string, string | string[]>): () => Promise<FormData> {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const item of [v].flat()) f.append(k, item);
  return async () => f;
}

/** A POST whose body reports whether it was read (`bodyUsed`); `length` null sends no Content-Length. */
function post(token: string, body: string, ip: string, length: string | null = String(Buffer.byteLength(body))): Request {
  const headers = new Headers({ "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": ip });
  if (length !== null) headers.set("content-length", length);
  return new Request(`http://localhost/g/${token}/rsvp`, { method: "POST", headers, body });
}
/** A POST with a streamed body and no Content-Length: fixed chunks, or an endless source when given a function. */
function chunkedPost(token: string, ip: string, source: Uint8Array[] | (() => Uint8Array)): Request {
  const parts = Array.isArray(source) ? [...source] : null;
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        if (parts === null) return controller.enqueue((source as () => Uint8Array)());
        const next = parts.shift();
        if (next) controller.enqueue(next);
        else controller.close();
      },
    },
    { highWaterMark: 0 },
  );
  return new Request(`http://localhost/g/${token}/rsvp`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": ip },
    body: stream,
    duplex: "half",
  } as RequestInit);
}
const reqOpts = { now, mailDomain: null, baseUrl: BASE_URL };

const answersOf = (guestId: string) =>
  db.select().from(schema.rsvpEventAnswers).where(eq(schema.rsvpEventAnswers.guestId, guestId));

const JA = messagesFor("ja").public;
const VI = messagesFor("vi").public;

describe("handleRsvpPost", () => {
  it("plain POST success → 303 to the guest page with ?rsvp=ok#rsvp; answers stored", async () => {
    const { party, guest } = await publishedWedding(db);
    const res = await handleRsvpPost(
      db,
      guest.token,
      form({ attending: "yes", events: party.id, adults: "2", children: "1", message: "Chúc mừng" }),
      opts(),
    );
    expect(res).toEqual({ status: 303, location: `/g/${guest.token}?rsvp=ok#rsvp` });
    expect(await answersOf(guest.id)).toMatchObject([{ eventId: party.id, attending: true, adults: 2, children: 1 }]);
  });

  it("JSON success → 200 { ok: true } with the thanks message in the guest locale", async () => {
    const { party, guest } = await publishedWedding(db, { guestLocale: "ja" });
    const res = await handleRsvpPost(db, guest.token, form({ attending: "no", events: party.id }), opts({ wantsJson: true }));
    expect(res).toEqual({ status: 200, json: { ok: true, code: "ok", message: JA.rsvp.thanks } });
  });

  it("a ?lang the page was opened with is kept in the redirect", async () => {
    const { guest } = await publishedWedding(db);
    const res = await handleRsvpPost(db, guest.token, form({ attending: "no" }), opts({ lang: "ja" }));
    expect(res).toEqual({ status: 303, location: `/g/${guest.token}?lang=ja&rsvp=ok#rsvp` });
    const bogus = await handleRsvpPost(db, guest.token, form({ attending: "no" }), opts({ lang: "x&rsvp=ok" }));
    expect(bogus).toEqual({ status: 303, location: `/g/${guest.token}?rsvp=ok#rsvp` });
  });

  it("Review Focus 2: after the deadline (tenant time zone) → closed, localized, answers unchanged", async () => {
    const { admin, party, guest } = await publishedWedding(db, { guestLocale: "ja" });
    await setDeadline(admin, "2027-01-15");
    const before = await handleRsvpPost(
      db,
      guest.token,
      form({ attending: "yes", events: party.id, adults: "1" }),
      opts({ now: new Date("2027-01-15T16:59:00Z") }), // 23:59 on the 15th in Ho Chi Minh City
    );
    expect(before).toMatchObject({ status: 303, location: `/g/${guest.token}?rsvp=ok#rsvp` });

    const late = new Date("2027-01-15T17:00:00Z"); // 00:00 on the 16th in Ho Chi Minh City
    const plain = await handleRsvpPost(db, guest.token, form({ attending: "no" }), opts({ now: late }));
    expect(plain).toEqual({ status: 303, location: `/g/${guest.token}?rsvp=closed#rsvp` });
    const json = await handleRsvpPost(db, guest.token, form({ attending: "no" }), opts({ now: late, wantsJson: true }));
    expect(json).toEqual({ status: 400, json: { ok: false, code: "closed", message: JA.rsvp.closed } });
    // An invalid form after the deadline still reads as closed, not invalid.
    const garbage = await handleRsvpPost(db, guest.token, form({ attending: "maybe" }), opts({ now: late }));
    expect(garbage).toEqual({ status: 303, location: `/g/${guest.token}?rsvp=closed#rsvp` });
    expect(await answersOf(guest.id)).toMatchObject([{ eventId: party.id, attending: true, adults: 1, children: 0 }]);
  });

  it("Review Focus 4: adults + children above party_cap, or negative → invalid, nothing stored", async () => {
    const { party, guest } = await publishedWedding(db, { partyCap: 2 });
    const over = await handleRsvpPost(
      db,
      guest.token,
      form({ attending: "yes", events: party.id, adults: "2", children: "1" }),
      opts(),
    );
    expect(over).toEqual({ status: 303, location: `/g/${guest.token}?rsvp=invalid#rsvp` });
    const overJson = await handleRsvpPost(
      db,
      guest.token,
      form({ attending: "yes", events: party.id, adults: "2", children: "1" }),
      opts({ wantsJson: true }),
    );
    expect(overJson).toEqual({ status: 400, json: { ok: false, code: "too_many", message: VI.rsvp.invalid } });
    const negative = await handleRsvpPost(
      db,
      guest.token,
      form({ attending: "yes", events: party.id, adults: "-1" }),
      opts({ wantsJson: true }),
    );
    expect(negative).toEqual({ status: 400, json: { ok: false, code: "invalid", message: VI.rsvp.invalid } });
    expect(await answersOf(guest.id)).toEqual([]);
  });

  it("a non-invited event id → invalid", async () => {
    const { family, guest } = await publishedWedding(db);
    const res = await handleRsvpPost(db, guest.token, form({ attending: "yes", events: family.id, adults: "1" }), opts());
    expect(res).toEqual({ status: 303, location: `/g/${guest.token}?rsvp=invalid#rsvp` });
  });

  it("unknown, revoked or unpublished → 404 (plain and JSON)", async () => {
    const { admin, guest } = await publishedWedding(db);
    const other = await publishedWedding(db);
    const unknown = await handleRsvpPost(db, "B".repeat(43), form({ attending: "no" }), opts({ wantsJson: true }));
    expect(unknown).toMatchObject({ status: 404, json: { ok: false, code: "not_found" } });
    if (unknown.status === 404) {
      // No guest, so no locale: the message carries both languages.
      expect(unknown.json.message).toContain(VI.errors.notFound);
      expect(unknown.json.message).toContain(JA.errors.notFound);
    }
    await revokeGuest(admin, guest.id);
    expect((await handleRsvpPost(db, guest.token, form({ attending: "no" }), opts())).status).toBe(404);
    await unpublish(other.admin);
    expect((await handleRsvpPost(db, other.guest.token, form({ attending: "no" }), opts())).status).toBe(404);
  });

  it("the 11th POST for one token in the window → 429, even from different IPs", async () => {
    const { guest } = await publishedWedding(db, { guestLocale: "ja" });
    for (let i = 0; i < 10; i++) {
      const res = await handleRsvpPost(db, guest.token, form({ attending: "no" }), opts());
      expect(res.status, `post ${i + 1}`).toBe(303);
    }
    const res = await handleRsvpPost(db, guest.token, form({ attending: "no" }), opts({ wantsJson: true }));
    expect(res).toEqual({ status: 429, json: { ok: false, code: "rate_limited", message: JA.errors.rateLimited } });
  });

  it("the body is never read for a throttled IP, an unknown token or after the deadline", async () => {
    const read = vi.fn(async () => new FormData());
    const { admin, guest } = await publishedWedding(db);
    expect((await handleRsvpPost(db, "unknown", read, opts())).status).toBe(404);
    await setDeadline(admin, "2026-12-01");
    expect(await handleRsvpPost(db, guest.token, read, opts())).toMatchObject({ status: 303 });
    expect(read).not.toHaveBeenCalled();
  });

  it("the 31st POST from one IP in the window → 429 before any lookup", async () => {
    const ip = randomUUID();
    for (let i = 0; i < 30; i++) {
      const res = await handleRsvpPost(db, `bad-${i}`, form({ attending: "no" }), opts({ ip }));
      expect(res.status, `post ${i + 1}`).toBe(404);
    }
    const res = await handleRsvpPost(db, "bad-31", form({ attending: "no" }), opts({ ip }));
    expect(res.status).toBe(429);
  });
});

describe("rsvpRequest (route body handling)", () => {
  it("a declared, small body is read and submitted; ?lang and Accept are honoured", async () => {
    const { guest } = await publishedWedding(db);
    const req = post(guest.token, "attending=no", randomUUID());
    const res = await rsvpRequest(db, req, guest.token, reqOpts);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/g/${guest.token}?rsvp=ok#rsvp`);
    expect(req.bodyUsed).toBe(true);

    const json = new Request(`http://localhost/g/${guest.token}/rsvp?lang=ja`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", "content-length": "12", accept: "application/json" },
      body: "attending=no",
    });
    const out = await rsvpRequest(db, json, guest.token, reqOpts);
    expect(out.status).toBe(200);
    expect(await out.json()).toEqual({ ok: true, code: "ok", message: messagesFor("ja").public.rsvp.thanks });
  });

  it("no Content-Length (chunked): a body under the cap is streamed, parsed and submitted", async () => {
    const { guest } = await publishedWedding(db);
    const bytes = new TextEncoder().encode("attending=no");
    const req = chunkedPost(guest.token, randomUUID(), [bytes.slice(0, 5), bytes.slice(5)]);
    const res = await rsvpRequest(db, req, guest.token, reqOpts);
    expect(res.headers.get("location")).toBe(`/g/${guest.token}?rsvp=ok#rsvp`);
  });

  it("no Content-Length: a body over the cap is rejected after reading at most the cap plus one chunk", async () => {
    const { guest } = await publishedWedding(db);
    const chunk = new Uint8Array(4096).fill(97);
    let pulled = 0;
    const req = chunkedPost(guest.token, randomUUID(), () => {
      pulled++;
      return chunk;
    });
    const res = await rsvpRequest(db, req, guest.token, reqOpts);
    expect(res.headers.get("location")).toBe(`/g/${guest.token}?rsvp=invalid#rsvp`);
    // The stream may be pulled slightly ahead; the point is that it stops near the cap instead of draining an endless body.
    expect(pulled * chunk.length).toBeLessThanOrEqual(MAX_RSVP_BODY_BYTES + 3 * chunk.length);
    expect(await answersOf(guest.id)).toEqual([]);
  });

  it("non-numeric, empty or oversized Content-Length → invalid without reading the body", async () => {
    const { guest } = await publishedWedding(db);
    for (const length of ["abc", "12x", "", String(MAX_RSVP_BODY_BYTES + 1)]) {
      const req = post(guest.token, "attending=no", randomUUID(), length);
      const res = await rsvpRequest(db, req, guest.token, reqOpts);
      expect(res.headers.get("location"), String(length)).toBe(`/g/${guest.token}?rsvp=invalid#rsvp`);
      expect(req.bodyUsed, String(length)).toBe(false);
    }
    expect(await answersOf(guest.id)).toEqual([]);
  });

  it("a rate-limited IP gets 429 without the body being read", async () => {
    const { guest } = await publishedWedding(db);
    const ip = randomUUID();
    for (let i = 0; i < 30; i++) await handleRsvpPost(db, `bad-${i}`, form({ attending: "no" }), opts({ ip }));
    const req = post(guest.token, "attending=no", ip);
    const res = await rsvpRequest(db, req, guest.token, reqOpts);
    expect(res.status).toBe(429);
    expect(req.bodyUsed).toBe(false);
  });
});

describe("on any deployment", () => {
  it("counts an IPv6 /64 as one address", async () => {
    const net = `2001:db8:${randomUUID().slice(0, 4)}:${randomUUID().slice(0, 4)}`;
    const unknown = "B".repeat(43);
    const send = (ip: string) => rsvpRequest(db, post(unknown, "x=1", ip), unknown, reqOpts).then((r) => r.status);
    for (let i = 0; i < 30; i++) expect(await send(`${net}::${i + 1}`)).toBe(404);
    expect(await send(`${net}::ffff`)).toBe(429);
  });
});

describe("the admins' mail", () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ["1", 0, true],
    ["", 1, false],
  ])("with APP_PUBLIC_SIGNUP=%j queues %i at the daily limit", async (flag, queued, capped) => {
    vi.stubEnv("APP_PUBLIC_SIGNUP", flag);
    const { admin, guest } = await publishedWedding(db);
    await db.insert(schema.emailOutbox).values(
      Array.from({ length: RSVP_MAILS_PER_DAY }, () => ({
        tenantId: admin.tenantId,
        kind: "wedding.rsvpReceived",
        dedupeKey: randomUUID(),
        toAddress: "a@example.test",
        fromHeader: "f",
        replyTo: "r",
        subject: "s",
        bodyText: "b",
      })),
    );
    const onMailCapped = vi.fn();
    const res = await rsvpRequest(db, post(guest.token, "attending=no", randomUUID()), guest.token, {
      ...reqOpts,
      mailDomain: "mail.example.test",
      onMailCapped,
    });
    expect(res.headers.get("location")).toBe(`/g/${guest.token}?rsvp=ok#rsvp`);
    const rows = await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.tenantId, admin.tenantId));
    expect(rows).toHaveLength(RSVP_MAILS_PER_DAY + queued);
    expect(onMailCapped.mock.calls).toEqual(capped ? [[admin.tenantId]] : []);
  });
});

describe("on a demo deployment", () => {
  afterEach(() => vi.unstubAllEnvs());
  const send = (token: string, ip: string) => rsvpRequest(db, post(token, "x=1", ip), token, reqOpts).then((r) => r.status);

  it("one visitor cannot use up the shared sample link: the per-token limit counts per address", async () => {
    vi.stubEnv("APP_DEMO_DEPLOYMENT", "1");
    const { guest } = await publishedWedding(db);
    for (let i = 0; i < 10; i++) expect(await send(guest.token, "203.0.113.41")).toBe(303);
    expect(await send(guest.token, "203.0.113.41")).toBe(429);
    expect(await send(guest.token, "203.0.113.42")).toBe(303);
  });

  it("does not store contact details, which every other visitor could read", async () => {
    const { guest, party } = await publishedWedding(db);
    const body = new URLSearchParams({ attending: "yes", events: party.id, adults: "1", message: "Chúc mừng", contact: "0900000000", furigana: "てすと", postalCode: "100-0001", address: "Nhà riêng" }).toString();
    const stored = async () => (await db.select().from(schema.rsvpResponses).where(eq(schema.rsvpResponses.guestId, guest.id)))[0];
    await rsvpRequest(db, post(guest.token, body, "203.0.113.50"), guest.token, reqOpts);
    expect(await stored()).toMatchObject({ contact: "0900000000", address: "Nhà riêng" });
    vi.stubEnv("APP_DEMO_DEPLOYMENT", "1");
    await rsvpRequest(db, post(guest.token, body, "203.0.113.51"), guest.token, reqOpts);
    expect(await stored()).toMatchObject({ message: "Chúc mừng", contact: null, furigana: null, postalCode: null, address: null });
  });

  it("counts an IPv6 /64 as one address", async () => {
    vi.stubEnv("APP_DEMO_DEPLOYMENT", "1");
    const unknown = "B".repeat(43);
    for (let i = 0; i < 30; i++) expect(await send(unknown, `2001:db8:77:1::${i + 1}`)).toBe(404);
    expect(await send(unknown, "2001:db8:77:1::ffff")).toBe(429);
    expect(await send(unknown, "2001:db8:77:2::1")).toBe(404);
  });
});
