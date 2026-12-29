import { randomUUID } from "node:crypto";
import { eq, inArray, schema } from "@app/db";
import {
  DRY_RUN_PROVIDER_PREFIX,
  MailError,
  type DeliveryState,
  type Mailer,
  type MailMessage,
} from "@app/mail";
import { afterAll, describe, expect, it, vi } from "vitest";
import { ForbiddenError } from "../errors.js";
import { jobSummaryOf } from "../jobs/job-error.js";
import { addMember, closeTestDb, makeTenantCtx, testDb } from "../test/db.js";
import {
  UNKNOWN_OUTCOME,
  deliverDueEmails,
  dispatchNow,
  enqueueMail,
  finalFailedOf,
  listOutbox,
  MailFinalFailedError,
  mailJobOutcome,
  mayHaveBeenAccepted,
  pollDeliveries,
  type MailDeps,
  type MailInput,
} from "./outbox.js";

const db = testDb();
afterAll(closeTestDb);

const HOUR = 3_600_000;
const NOW = new Date("2026-10-20T03:00:00Z");
const log = { info() {}, warn() {}, error() {}, debug() {} } as unknown as MailDeps["log"];

type Step = { providerId: string } | Error;
function fakeMailer(
  script: Step[] = [],
  opts: {
    delayMs?: number;
    states?: DeliveryState[];
    mode?: Mailer["mode"];
    delivery?: (providerId: string) => DeliveryState | Error;
  } = {},
) {
  const sent: MailMessage[] = [];
  const polled: string[] = [];
  const mailer: Mailer = {
    mode: opts.mode ?? "live",
    async send(msg) {
      sent.push(msg);
      if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
      const step = script.shift() ?? { providerId: `prov_${randomUUID()}` };
      if (step instanceof Error) throw step;
      return step;
    },
    async getDelivery(providerId) {
      polled.push(providerId);
      if (opts.delivery) {
        const r = opts.delivery(providerId);
        if (r instanceof Error) throw r;
        return r;
      }
      return opts.states?.shift() ?? "delivered";
    },
  };
  return { mailer, sent, polled };
}

const deps = (mailer: Mailer, now = NOW): MailDeps => ({ db, mailer, log, now: () => now });

function input(tenantId: string | null, over: Partial<MailInput> = {}): MailInput {
  return {
    tenantId,
    kind: "test",
    to: "to@example.test",
    from: '"Acme" <no-reply@mail.test>',
    replyTo: "no-reply@mail.test",
    subject: "Hello",
    bodyText: "Body",
    ...over,
  };
}

async function enqueue(tenantId: string | null, over: Partial<MailInput> = {}): Promise<string> {
  const r = await enqueueMail(db, input(tenantId, over));
  if (!r) throw new Error("enqueue returned null");
  return r.id;
}

async function row(id: string) {
  const [r] = await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.id, id));
  if (!r) throw new Error("row missing");
  return r;
}

const patch = (id: string, set: Partial<typeof schema.emailOutbox.$inferInsert>) =>
  db.update(schema.emailOutbox).set(set).where(eq(schema.emailOutbox.id, id));

const AMBIGUOUS_ERROR = "transient:network:Resend request failed: network (AbortError)";

async function waitFor(cond: () => boolean | Promise<boolean>, what: string) {
  for (let i = 0; i < 200; i++) {
    if (await cond()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`timed out waiting for ${what}`);
}

/** A due failed row whose earlier attempt may have been accepted. */
async function ambiguousFailedRow(tenantId: string, firstAttemptAgoMs: number): Promise<string> {
  const id = await enqueue(tenantId);
  await patch(id, {
    status: "failed",
    attempts: 1,
    lastError: AMBIGUOUS_ERROR,
    firstAttemptAt: new Date(NOW.getTime() - firstAttemptAgoMs),
    nextAttemptAt: new Date(NOW.getTime() - HOUR),
  });
  return id;
}

/** A row Resend already accepted, ready for pollDeliveries. */
async function sentRow(tenantId: string, providerId: string): Promise<string> {
  const id = await enqueue(tenantId);
  await patch(id, { status: "sent", providerMessageId: providerId, sentAt: NOW });
  return id;
}

describe("enqueueMail", () => {
  it("enqueue with the same dedupeKey twice returns null the second time", async () => {
    const ctx = await makeTenantCtx(db);
    const first = await enqueueMail(db, input(ctx.tenantId, { dedupeKey: "k1" }));
    const second = await enqueueMail(db, input(ctx.tenantId, { dedupeKey: "k1" }));
    expect(first?.id).toBeTruthy();
    expect(second).toBeNull();
  });

  it("two enqueues without dedupeKey for the same tenant both succeed", async () => {
    const ctx = await makeTenantCtx(db);
    const a = await enqueueMail(db, input(ctx.tenantId));
    const b = await enqueueMail(db, input(ctx.tenantId));
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    expect(a?.id).not.toBe(b?.id);
  });

  it("dedupes platform mail with a null tenant", async () => {
    const key = randomUUID();
    expect(await enqueueMail(db, input(null, { dedupeKey: key }))).not.toBeNull();
    expect(await enqueueMail(db, input(null, { dedupeKey: key }))).toBeNull();
  });
});

describe("deliverDueEmails", () => {
  it("sends a queued row with the row id as idempotency key", async () => {
    const ctx = await makeTenantCtx(db);
    const id = await enqueue(ctx.tenantId, { bodyText: "a\n\nb" });
    const { mailer, sent } = fakeMailer([{ providerId: "prov_1" }]);
    const res = await deliverDueEmails(deps(mailer), { ids: [id] });
    expect(res).toMatchObject({ sent: 1, failed: 0, retried: 0 });
    expect(sent[0]?.idempotencyKey).toBe(id);
    expect(sent[0]?.html).toBe("<p>a</p><p>b</p>");
    expect(await row(id)).toMatchObject({
      status: "sent",
      providerMessageId: "prov_1",
      lastError: null,
    });
  });

  it("sent row has its body blanked", async () => {
    const ctx = await makeTenantCtx(db);
    const id = await enqueue(ctx.tenantId, { bodyText: "https://x.test/invite/secret", bodyHtml: "<p>secret</p>" });
    const { mailer, sent } = fakeMailer([{ providerId: "prov_b" }]);
    await deliverDueEmails(deps(mailer), { ids: [id] });
    expect(sent[0]?.text).toContain("secret");
    expect(await row(id)).toMatchObject({ status: "sent", bodyText: "", bodyHtml: null });
  });

  it("a failed attempt keeps the body for the retry", async () => {
    const ctx = await makeTenantCtx(db);
    const id = await enqueue(ctx.tenantId, { bodyText: "keep me" });
    const { mailer } = fakeMailer([new MailError("transient", "Resend responded with HTTP 503", 503)]);
    await deliverDueEmails(deps(mailer), { ids: [id] });
    expect(await row(id)).toMatchObject({ status: "failed", bodyText: "keep me" });
  });

  it("transient error schedules a retry with backoff", async () => {
    const ctx = await makeTenantCtx(db);
    const id = await enqueue(ctx.tenantId);
    const { mailer } = fakeMailer([
      new MailError("transient", "Resend responded with HTTP 503", 503),
    ]);
    const res = await deliverDueEmails(deps(mailer), { ids: [id] });
    expect(res).toMatchObject({ sent: 0, failed: 0, retried: 1 });
    const r = await row(id);
    expect(r.status).toBe("failed");
    expect(r.attempts).toBe(1);
    expect(r.nextAttemptAt?.getTime()).toBe(NOW.getTime() + HOUR);
    expect(r.lastError).toMatch(/^transient:503:/);
  });

  it("permanent error marks failed", async () => {
    const ctx = await makeTenantCtx(db);
    const id = await enqueue(ctx.tenantId);
    const { mailer } = fakeMailer([
      new MailError("permanent", "Resend responded with HTTP 422", 422),
    ]);
    const res = await deliverDueEmails(deps(mailer), { ids: [id] });
    expect(res).toMatchObject({ sent: 0, failed: 1, retried: 0 });
    const r = await row(id);
    expect(r.status).toBe("failed");
    expect(r.nextAttemptAt).toBeNull();
  });

  it("an auth error undoes the claim and throws", async () => {
    const ctx = await makeTenantCtx(db);
    const id = await enqueue(ctx.tenantId);
    const { mailer } = fakeMailer([new MailError("auth", "Resend responded with HTTP 401", 401)]);
    await expect(deliverDueEmails(deps(mailer), { ids: [id] })).rejects.toBeInstanceOf(MailError);
    expect(await row(id)).toMatchObject({
      status: "queued",
      attempts: 0,
      claimedAt: null,
      firstAttemptAt: null,
    });
  });

  it("ambiguous timeout is not re-sent before the stale-claim window", async () => {
    const ctx = await makeTenantCtx(db);
    const id = await enqueue(ctx.tenantId);
    const timeout = new MailError("transient", "Resend request failed: network (AbortError)");
    const { mailer, sent } = fakeMailer([timeout]);
    await deliverDueEmails(deps(mailer), { ids: [id] });
    expect(sent).toHaveLength(1);

    // Backoff not elapsed: not due.
    await deliverDueEmails(deps(mailer, new Date(NOW.getTime() + 30 * 60_000)), { ids: [id] });
    expect(sent).toHaveLength(1);

    // A run that died mid-send leaves `sending`: not claimed again until the claim is stale.
    await patch(id, { status: "sending", claimedAt: new Date(NOW.getTime() - 30 * 60_000) });
    await deliverDueEmails(deps(mailer), { ids: [id] });
    expect(sent).toHaveLength(1);

    await patch(id, { claimedAt: new Date(NOW.getTime() - 2 * HOUR) });
    await deliverDueEmails(deps(mailer), { ids: [id] });
    expect(sent).toHaveLength(2);
    expect(sent[1]?.idempotencyKey).toBe(id);
    expect((await row(id)).status).toBe("sent");
  });

  it("ambiguous row older than KEY_TRUST_MS is marked unknown_outcome, not re-sent", async () => {
    const ctx = await makeTenantCtx(db);
    const id = await enqueue(ctx.tenantId);
    await patch(id, {
      status: "failed",
      attempts: 1,
      lastError: "transient:network:Resend request failed: network (AbortError)",
      firstAttemptAt: new Date(NOW.getTime() - 25 * HOUR),
      nextAttemptAt: new Date(NOW.getTime() - HOUR),
    });
    const { mailer, sent } = fakeMailer();
    const res = await deliverDueEmails(deps(mailer), { ids: [id] });
    expect(sent).toHaveLength(0);
    expect(res).toMatchObject({ sent: 0, failed: 1, retried: 0 });
    expect(await row(id)).toMatchObject({
      status: "failed",
      lastError: UNKNOWN_OUTCOME,
      nextAttemptAt: null,
    });
  });

  it("two concurrent deliverDueEmails claim each row once", async () => {
    const ctx = await makeTenantCtx(db);
    const id = await enqueue(ctx.tenantId);
    const { mailer, sent } = fakeMailer([], { delayMs: 150 });
    const [a, b] = await Promise.all([
      deliverDueEmails(deps(mailer), { ids: [id] }),
      deliverDueEmails(deps(mailer), { ids: [id] }),
    ]);
    expect(sent).toHaveLength(1);
    expect(a.sent + b.sent).toBe(1);
  });

  it("a run skips, without waiting, a row another transaction holds FOR UPDATE", async () => {
    const ctx = await makeTenantCtx(db);
    const id = await enqueue(ctx.tenantId);
    const { mailer, sent } = fakeMailer();

    let release!: () => void;
    const released = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const holding = new Promise<void>((r) => (locked = r));
    const holder = db.transaction(async (tx) => {
      await tx
        .select({ id: schema.emailOutbox.id })
        .from(schema.emailOutbox)
        .where(eq(schema.emailOutbox.id, id))
        .for("update");
      locked();
      await released;
    });
    await holding;

    try {
      // Without SKIP LOCKED the claim waits for the holder and this race times out.
      const run = deliverDueEmails(deps(mailer), { ids: [id] });
      const outcome = await Promise.race([
        run,
        new Promise<"blocked">((r) => setTimeout(() => r("blocked"), 3000)),
      ]);
      expect(outcome, "deliverDueEmails blocked on a row lock held elsewhere").not.toBe("blocked");
      expect(outcome).toMatchObject({ sent: 0, failed: 0, retried: 0 });
      expect(sent).toHaveLength(0);
      expect((await row(id)).status).toBe("queued");
    } finally {
      release();
      await holder;
    }

    expect((await deliverDueEmails(deps(mailer), { ids: [id] })).sent).toBe(1);
    expect(sent).toHaveLength(1);
  });

  it("a run whose claim was taken over does not overwrite the newer claim's row", async () => {
    const ctx = await makeTenantCtx(db);
    const id = await enqueue(ctx.tenantId);

    let releaseA!: () => void;
    const aGo = new Promise<void>((r) => (releaseA = r));
    const a = fakeMailer();
    const aSend = a.mailer.send;
    a.mailer.send = async (msg) => {
      await aSend(msg);
      await aGo;
      throw new MailError("transient", "Resend responded with HTTP 503", 503);
    };
    let releaseB!: () => void;
    const bGo = new Promise<void>((r) => (releaseB = r));
    const b = fakeMailer();
    const bSend = b.mailer.send;
    b.mailer.send = async (msg) => {
      await bGo;
      return bSend(msg);
    };

    const later = new Date(NOW.getTime() + 2 * HOUR);
    const runA = deliverDueEmails(deps(a.mailer), { ids: [id] });
    await waitFor(() => a.sent.length === 1, "run A to be mid-send");
    // A's claim is two hours old: run B takes the row over and is mid-send when A reports back.
    const runB = deliverDueEmails(deps(b.mailer, later), { ids: [id] });
    await waitFor(
      async () => (await row(id)).claimedAt?.getTime() === later.getTime(),
      "run B to claim",
    );

    releaseA();
    expect(await runA).toMatchObject({ sent: 0, failed: 0, retried: 0 });
    // A's failure must not touch B's claim.
    const mid = await row(id);
    expect(mid).toMatchObject({ status: "sending", attempts: 0, lastError: null });
    expect(mid.claimedAt?.getTime()).toBe(later.getTime());

    releaseB();
    expect(await runB).toMatchObject({ sent: 1 });
    expect(await row(id)).toMatchObject({ status: "sent" });
  });

  it("an auth error on a reclaimed sending row restores the prior claim", async () => {
    const ctx = await makeTenantCtx(db);
    const id = await enqueue(ctx.tenantId);
    const claimedAt = new Date(NOW.getTime() - 2 * HOUR);
    const firstAttemptAt = new Date(NOW.getTime() - 3 * HOUR);
    await patch(id, { status: "sending", claimedAt, firstAttemptAt, attempts: 1 });
    const { mailer, sent } = fakeMailer([
      new MailError("auth", "Resend responded with HTTP 401", 401),
    ]);
    await expect(deliverDueEmails(deps(mailer), { ids: [id] })).rejects.toBeInstanceOf(MailError);
    expect(sent).toHaveLength(1);
    const r = await row(id);
    expect(r).toMatchObject({ status: "sending", attempts: 1 });
    expect(r.claimedAt?.getTime()).toBe(claimedAt.getTime());
    expect(r.firstAttemptAt?.getTime()).toBe(firstAttemptAt.getTime());
  });

  it("a 429 after an ambiguous attempt keeps the doubt and the key-trust clock", async () => {
    const ctx = await makeTenantCtx(db);
    const id = await ambiguousFailedRow(ctx.tenantId, 2 * HOUR);
    const { mailer } = fakeMailer([
      new MailError("transient", "Resend responded with HTTP 429", 429),
    ]);
    expect(await deliverDueEmails(deps(mailer), { ids: [id] })).toMatchObject({ retried: 1 });
    const r = await row(id);
    expect(r.lastError).toMatch(/^transient:429:/);
    expect(r.lastError).toMatch(/\(an earlier attempt may have been accepted\)$/);
    expect(mayHaveBeenAccepted(r.lastError)).toBe(true);

    // Still doubtful once the key is no longer trusted: not re-sent.
    await patch(id, { nextAttemptAt: new Date(NOW.getTime() - 1) });
    const late = new Date(NOW.getTime() + 22 * HOUR);
    const next = fakeMailer();
    expect(await deliverDueEmails(deps(next.mailer, late), { ids: [id] })).toMatchObject({
      failed: 1,
    });
    expect(next.sent).toHaveLength(0);
    expect((await row(id)).lastError).toBe(UNKNOWN_OUTCOME);
  });

  it("a 429 on a row with no earlier ambiguous attempt stays unmarked", async () => {
    const ctx = await makeTenantCtx(db);
    const id = await enqueue(ctx.tenantId);
    const { mailer } = fakeMailer([
      new MailError("transient", "Resend responded with HTTP 429", 429),
    ]);
    await deliverDueEmails(deps(mailer), { ids: [id] });
    const r = await row(id);
    expect(r.lastError).toMatch(/^transient:429:/);
    expect(mayHaveBeenAccepted(r.lastError)).toBe(false);
  });

  it.each([
    { name: "just under 23 h is re-sent", offsetMs: -1, sends: true },
    { name: "exactly 23 h is unknown_outcome", offsetMs: 0, sends: false },
    { name: "just over 23 h is unknown_outcome", offsetMs: 1, sends: false },
  ])("ambiguous row, key-trust boundary: $name", async ({ offsetMs, sends }) => {
    const ctx = await makeTenantCtx(db);
    const id = await ambiguousFailedRow(ctx.tenantId, 23 * HOUR + offsetMs);
    const { mailer, sent } = fakeMailer();
    const res = await deliverDueEmails(deps(mailer), { ids: [id] });
    expect(sent).toHaveLength(sends ? 1 : 0);
    expect(res).toMatchObject(sends ? { sent: 1, failed: 0 } : { sent: 0, failed: 1 });
    expect((await row(id)).lastError).toBe(sends ? null : UNKNOWN_OUTCOME);
  });

  it("the 5th failed attempt is final (no backoff); the 4th still backs off 8 h", async () => {
    const ctx = await makeTenantCtx(db);
    const fourth = await enqueue(ctx.tenantId);
    const fifth = await enqueue(ctx.tenantId);
    for (const [id, attempts] of [
      [fourth, 3],
      [fifth, 4],
    ] as const) {
      await patch(id, {
        status: "failed",
        attempts,
        nextAttemptAt: new Date(NOW.getTime() - HOUR),
      });
    }
    const err = () => new MailError("transient", "Resend responded with HTTP 503", 503);
    const { mailer } = fakeMailer([err(), err()]);
    const res = await deliverDueEmails(deps(mailer), { ids: [fourth, fifth] });
    expect(res).toMatchObject({ retried: 1, failed: 1, failedIds: [fifth] });
    const r4 = await row(fourth);
    expect(r4.attempts).toBe(4);
    expect(r4.nextAttemptAt?.getTime()).toBe(NOW.getTime() + 8 * HOUR);
    const r5 = await row(fifth);
    expect(r5).toMatchObject({ status: "failed", attempts: 5, nextAttemptAt: null });
    expect(r5.lastError).toMatch(/^transient:503:/);
  });

  it("tenant_id null rows are delivered", async () => {
    const id = await enqueue(null, { dedupeKey: randomUUID() });
    const { mailer, sent } = fakeMailer();
    const res = await deliverDueEmails(deps(mailer), { ids: [id] });
    expect(res.sent).toBe(1);
    expect(sent).toHaveLength(1);
    expect((await row(id)).status).toBe("sent");
  });

  it("an empty ids filter sends nothing", async () => {
    const { mailer, sent } = fakeMailer();
    expect(await deliverDueEmails(deps(mailer), { ids: [] })).toEqual({
      sent: 0,
      failed: 0,
      retried: 0,
      failedIds: [],
    });
    expect(sent).toHaveLength(0);
  });
});

describe("dispatchNow", () => {
  it("dispatchNow sends one row immediately and leaves it queued on transient failure", async () => {
    const ctx = await makeTenantCtx(db);
    const ok = await enqueue(ctx.tenantId);
    const bad = await enqueue(ctx.tenantId);
    const { mailer, sent } = fakeMailer([
      { providerId: "prov_ok" },
      new MailError("transient", "Resend responded with HTTP 503", 503),
    ]);
    expect(await dispatchNow(deps(mailer), ok)).toBe("sent");
    expect(await dispatchNow(deps(mailer), bad)).toBe("queued");
    expect(sent).toHaveLength(2);
    // Scheduled for the retry, not final.
    expect((await row(bad)).nextAttemptAt).not.toBeNull();
  });

  it("a transient dispatchNow failure is picked up by the next 5-minute run", async () => {
    const ctx = await makeTenantCtx(db);
    const id = await enqueue(ctx.tenantId);
    const { mailer, sent } = fakeMailer([
      new MailError("transient", "Resend responded with HTTP 503", 503),
    ]);
    expect(await dispatchNow(deps(mailer), id)).toBe("queued");
    expect((await row(id)).nextAttemptAt?.getTime()).toBe(NOW.getTime());
    const later = new Date(NOW.getTime() + 5 * 60_000);
    const res = await deliverDueEmails(deps(mailer, later), { ids: [id] });
    expect(res.sent).toBe(1);
    expect(sent).toHaveLength(2);
    expect(sent[1]?.idempotencyKey).toBe(id);
  });

  it("passes cc to the mailer only when non-empty", async () => {
    const ctx = await makeTenantCtx(db);
    const withCc = await enqueue(ctx.tenantId, { cc: ["c@example.test"] });
    const without = await enqueue(ctx.tenantId);
    const { mailer, sent } = fakeMailer();
    await deliverDueEmails(deps(mailer), { ids: [withCc, without] });
    const byKey = new Map(sent.map((m) => [m.idempotencyKey, m]));
    expect(byKey.get(withCc)?.cc).toEqual(["c@example.test"]);
    expect(byKey.get(without)).not.toHaveProperty("cc");
  });

  it("returns failed on a permanent error", async () => {
    const ctx = await makeTenantCtx(db);
    const id = await enqueue(ctx.tenantId);
    const { mailer } = fakeMailer([
      new MailError("permanent", "Resend responded with HTTP 422", 422),
    ]);
    const error = vi.fn();
    expect(await dispatchNow({ ...deps(mailer), log: { ...log, error } as MailDeps["log"] }, id)).toBe("failed");
    // The row has no next attempt, so this line is the only trace: it names the row, never the address.
    expect(error).toHaveBeenCalledWith({ emailOutboxId: id }, expect.any(String));
    expect(JSON.stringify(error.mock.calls)).not.toContain("@");
  });
});

describe("pollDeliveries", () => {
  it("records bounces and leaves pending rows as sent", async () => {
    const ctx = await makeTenantCtx(db);
    const a = await enqueue(ctx.tenantId);
    const b = await enqueue(ctx.tenantId);
    await deliverDueEmails(deps(fakeMailer().mailer), { ids: [a, b] });
    const polled = fakeMailer([], { states: ["bounced", "pending"] });
    const res = await pollDeliveries(deps(polled.mailer), { ids: [a, b] });
    expect(res).toEqual({ checked: 2 });
    const rows = await db
      .select({ status: schema.emailOutbox.status })
      .from(schema.emailOutbox)
      .where(inArray(schema.emailOutbox.id, [a, b]));
    expect(rows.map((r) => r.status).sort()).toEqual(["bounced", "sent"]);
  });

  it("throws the last error when every polled row fails, leaving statuses alone", async () => {
    const ctx = await makeTenantCtx(db);
    const a = await sentRow(ctx.tenantId, `prov_${randomUUID()}`);
    const b = await sentRow(ctx.tenantId, `prov_${randomUUID()}`);
    const boom = new MailError("transient", "Resend responded with HTTP 503", 503);
    const { mailer, polled } = fakeMailer([], { delivery: () => boom });
    await expect(pollDeliveries(deps(mailer), { ids: [a, b] })).rejects.toBe(boom);
    expect(polled).toHaveLength(2);
    expect((await row(a)).status).toBe("sent");
    expect((await row(b)).status).toBe("sent");
  });

  it("a permanent poll error stamps deliveryCheckedAt without guessing a status", async () => {
    const ctx = await makeTenantCtx(db);
    const goneId = `prov_${randomUUID()}`;
    const gone = await sentRow(ctx.tenantId, goneId);
    const flaky = await sentRow(ctx.tenantId, `prov_${randomUUID()}`);
    const okId = `prov_${randomUUID()}`;
    const ok = await sentRow(ctx.tenantId, okId);
    const { mailer } = fakeMailer([], {
      delivery: (id) =>
        id === goneId
          ? new MailError("permanent", "Resend responded with HTTP 404", 404)
          : id === okId
            ? "delivered"
            : new MailError("transient", "Resend responded with HTTP 503", 503),
    });
    expect(await pollDeliveries(deps(mailer), { ids: [gone, flaky, ok] })).toEqual({ checked: 1 });
    expect(await row(gone)).toMatchObject({ status: "sent" });
    expect((await row(gone)).deliveryCheckedAt?.getTime()).toBe(NOW.getTime());
    // A transient error is asked again next run, so it keeps its place at the front.
    expect(await row(flaky)).toMatchObject({ status: "sent", deliveryCheckedAt: null });
    expect((await row(ok)).status).toBe("delivered");
  });

  it("an auth error aborts the poll on the first row", async () => {
    const ctx = await makeTenantCtx(db);
    const a = await sentRow(ctx.tenantId, `prov_${randomUUID()}`);
    const b = await sentRow(ctx.tenantId, `prov_${randomUUID()}`);
    const { mailer, polled } = fakeMailer([], {
      delivery: () => new MailError("auth", "Resend responded with HTTP 401", 401),
    });
    await expect(pollDeliveries(deps(mailer), { ids: [a, b] })).rejects.toMatchObject({
      kind: "auth",
    });
    expect(polled).toHaveLength(1);
    expect(await row(a)).toMatchObject({ status: "sent", deliveryCheckedAt: null });
    expect(await row(b)).toMatchObject({ status: "sent", deliveryCheckedAt: null });
  });

  it("each mailer polls only the ids it issued: dry-run never sees live ids and vice versa", async () => {
    const ctx = await makeTenantCtx(db);
    const liveId = `prov_${randomUUID()}`;
    const dryId = `${DRY_RUN_PROVIDER_PREFIX}${randomUUID()}`;
    const live = await sentRow(ctx.tenantId, liveId);
    const dry = await sentRow(ctx.tenantId, dryId);

    const dryMailer = fakeMailer([], { mode: "dry-run" });
    expect(await pollDeliveries(deps(dryMailer.mailer), { ids: [live, dry] })).toEqual({
      checked: 1,
    });
    expect(dryMailer.polled).toEqual([dryId]);

    const liveMailer = fakeMailer();
    expect(await pollDeliveries(deps(liveMailer.mailer), { ids: [live, dry] })).toEqual({
      checked: 1,
    });
    expect(liveMailer.polled).toEqual([liveId]);
  });
});

describe("listOutbox", () => {
  it("listOutbox is tenant-isolated", async () => {
    const a = await makeTenantCtx(db);
    const b = await makeTenantCtx(db);
    const ida = await enqueue(a.tenantId);
    await enqueue(b.tenantId);
    const rows = await listOutbox(a, { limit: 50 });
    expect(rows.map((r) => r.id)).toEqual([ida]);
  });

  it("filters by status and requires settings.manage", async () => {
    const ctx = await makeTenantCtx(db);
    await enqueue(ctx.tenantId);
    expect(await listOutbox(ctx, { status: "sent", limit: 10 })).toEqual([]);
    const member = await addMember(ctx, "member");
    await expect(listOutbox(member, { limit: 10 })).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("listOutbox rows carry no body fields", async () => {
    const ctx = await makeTenantCtx(db);
    await enqueue(ctx.tenantId, { bodyText: "secret", bodyHtml: "<p>secret</p>" });
    const [r] = await listOutbox(ctx, { limit: 5 });
    expect(Object.keys(r!).sort()).toEqual([
      "attempts",
      "createdAt",
      "id",
      "kind",
      "lastError",
      "nextAttemptAt",
      "providerMessageId",
      "sentAt",
      "status",
      "subject",
      "toAddress",
    ]);
  });

  it("does not list platform mail", async () => {
    const ctx = await makeTenantCtx(db);
    await enqueue(null, { dedupeKey: randomUUID() });
    expect(await listOutbox(ctx, { limit: 50 })).toEqual([]);
  });
});

describe("mailJobOutcome", () => {
  const base = { sent: 2, retried: 1, checked: 3 };

  it("returns the summary when nothing failed permanently", () => {
    const res = { ...base, failed: 0, failedIds: [] };
    expect(mailJobOutcome(res)).toBe(res);
  });

  it("fails the run, naming at most 10 rows and no recipients", () => {
    const failedIds = Array.from({ length: 12 }, () => randomUUID());
    let err: unknown;
    try {
      mailJobOutcome({ ...base, failed: 12, failedIds });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(MailFinalFailedError);
    const e = err as MailFinalFailedError;
    expect(e.ids).toEqual(failedIds);
    expect(e.message).toContain(failedIds[9]);
    expect(e.message).not.toContain(failedIds[10]);
    expect(e.message).toContain("and 2 more");
    expect(finalFailedOf(e)).toBe(12);
    const summary = jobSummaryOf(e) as { failed: number; failedIds: string[]; sent: number };
    expect(summary.failedIds).toEqual(failedIds.slice(0, 10));
    expect(summary.failed).toBe(12);
    expect(summary.sent).toBe(2);
  });
});
