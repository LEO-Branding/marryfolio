import { randomUUID } from "node:crypto";
import { and, eq, schema } from "@app/db";
import { NotFoundError, ValidationError } from "@app/core";
import { addMember, closeTestDb, testDb } from "@app/core/test";
import { afterAll, describe, expect, it } from "vitest";
import { upsertEvent } from "./events.js";
import { createGuest, revokeGuest } from "./guests.js";
import {
  guestRsvpStatuses,
  RSVP_MAILS_PER_DAY,
  rsvpAnsweredEvents,
  rsvpSummary,
  submitRsvp,
  type RsvpInput,
} from "./rsvp.js";
import { publishedWithGuest } from "./test-support.js";
import { unpublish, updateWeddingSettings } from "./weddings.js";

const db = testDb();
afterAll(closeTestDb);

const BASE = "https://app.example.test";
const MAIL = { mailDomain: "mail.example.test", baseUrl: BASE };
const NO_MAIL = { mailDomain: null, baseUrl: BASE };
const now = new Date("2027-01-01T00:00:00Z");

const answersOf = (guestId: string) =>
  db.select().from(schema.rsvpEventAnswers).where(eq(schema.rsvpEventAnswers.guestId, guestId));
const responsesOf = (guestId: string) =>
  db.select().from(schema.rsvpResponses).where(eq(schema.rsvpResponses.guestId, guestId));
const outboxOf = (tenantId: string) =>
  db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.tenantId, tenantId));

const issuesOf = async (p: Promise<unknown>) => {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(ValidationError);
  return (err as ValidationError).issues;
};

describe("submitRsvp", () => {
  it("stores the answers and the response, audited with a guest actor", async () => {
    const { admin, event, guest } = await publishedWithGuest(db);
    const input: RsvpInput = {
      answers: [{ eventId: event.id, attending: true, adults: 2, children: 1, dietary: " chay " }],
      message: "Chúc mừng!",
      contact: "0900",
      furigana: "らん",
      postalCode: "100-0001",
      address: "Tokyo",
    };
    const out = await submitRsvp(db, guest.token, input, { now, ...NO_MAIL });
    expect(out).toEqual({ guestId: guest.id, updatedAt: now });
    expect(await answersOf(guest.id)).toMatchObject([
      { eventId: event.id, attending: true, adults: 2, children: 1, dietary: "chay" },
    ]);
    expect(await responsesOf(guest.id)).toMatchObject([
      { message: "Chúc mừng!", contact: "0900", furigana: "らん", postalCode: "100-0001", address: "Tokyo" },
    ]);
    const audits = await db
      .select()
      .from(schema.auditEvents)
      .where(and(eq(schema.auditEvents.tenantId, admin.tenantId), eq(schema.auditEvents.action, "rsvp.submit")));
    expect(audits).toMatchObject([{ actorUserId: null, targetType: "guest", targetId: guest.id }]);
  });

  it("a re-submit updates in place: one row per (guest, event)", async () => {
    const { event, guest } = await publishedWithGuest(db);
    await submitRsvp(
      db,
      guest.token,
      { answers: [{ eventId: event.id, attending: true, adults: 2, children: 0 }], message: "a" },
      { now, ...NO_MAIL },
    );
    const later = new Date("2027-01-02T00:00:00Z");
    const out = await submitRsvp(
      db,
      guest.token,
      { answers: [{ eventId: event.id, attending: false, adults: 2, children: 0 }] },
      { now: later, ...NO_MAIL },
    );
    expect(out.updatedAt).toEqual(later);
    // A declined answer carries no head count.
    expect(await answersOf(guest.id)).toMatchObject([{ attending: false, adults: 0, children: 0 }]);
    const responses = await responsesOf(guest.id);
    expect(responses).toHaveLength(1);
    expect(responses[0]).toMatchObject({ message: null, submittedAt: now, updatedAt: later });
  });

  it("an event the guest is not invited to is rejected at its index", async () => {
    const { admin, event, guest } = await publishedWithGuest(db);
    const other = await upsertEvent(admin, { kind: "vn_an_hoi", startsAt: new Date("2027-04-01T02:00:00Z") });
    expect(
      await issuesOf(
        submitRsvp(
          db,
          guest.token,
          {
            answers: [
              { eventId: event.id, attending: true, adults: 1, children: 0 },
              { eventId: other.id, attending: true, adults: 1, children: 0 },
            ],
          },
          { now, ...NO_MAIL },
        ),
      ),
    ).toEqual([{ path: "answers.1.eventId", message: "not_invited" }]);
    expect(await answersOf(guest.id)).toEqual([]);
  });

  it("more people than the party cap, or a negative count, is too_many", async () => {
    const { event, guest } = await publishedWithGuest(db);
    const at = (adults: number, children: number) =>
      submitRsvp(
        db,
        guest.token,
        { answers: [{ eventId: event.id, attending: true, adults, children }] },
        { now, ...NO_MAIL },
      );
    expect(await issuesOf(at(2, 2))).toEqual([{ path: "answers.0", message: "too_many" }]);
    expect(await issuesOf(at(-1, 1))).toEqual([{ path: "answers.0", message: "too_many" }]);
    expect(await issuesOf(at(1.5, 0))).toEqual([{ path: "answers.0", message: "too_many" }]);
    expect(await issuesOf(at(0, 0))).toEqual([{ path: "answers.0", message: "too_few" }]);
    await at(2, 1);
    expect(await answersOf(guest.id)).toMatchObject([{ adults: 2, children: 1 }]);
  });

  it("closes after the deadline's end of day in the tenant timezone, keeping earlier answers", async () => {
    const { admin, event, guest } = await publishedWithGuest(db);
    await updateWeddingSettings(admin, { rsvpDeadline: "2027-04-30" });
    const submit = (iso: string, adults: number) =>
      submitRsvp(
        db,
        guest.token,
        { answers: [{ eventId: event.id, attending: true, adults, children: 0 }] },
        { now: new Date(iso), ...NO_MAIL },
      );
    // Asia/Ho_Chi_Minh is UTC+7: 16:59Z is 23:59 on the deadline day, 17:00Z is the next day.
    await submit("2027-04-30T16:59:00Z", 1);
    expect(await issuesOf(submit("2027-04-30T17:00:00Z", 3))).toEqual([{ path: "deadline", message: "closed" }]);
    expect(await answersOf(guest.id)).toMatchObject([{ adults: 1 }]);
  });

  it("a revoked guest or an unpublished wedding is NotFound", async () => {
    const a = await publishedWithGuest(db);
    await revokeGuest(a.admin, a.guest.id);
    const input = { answers: [{ eventId: a.event.id, attending: true, adults: 1, children: 0 }] };
    await expect(submitRsvp(db, a.guest.token, input, { now, ...NO_MAIL })).rejects.toBeInstanceOf(NotFoundError);
    const b = await publishedWithGuest(db);
    await unpublish(b.admin);
    await expect(
      submitRsvp(db, b.guest.token, { ...input, answers: [{ ...input.answers[0]!, eventId: b.event.id }] }, {
        now,
        ...NO_MAIL,
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("a suspended workspace takes no answer until the suspension is lifted", async () => {
    const { admin, event, guest } = await publishedWithGuest(db);
    const suspend = (at: Date | null) =>
      db.update(schema.tenants).set({ suspendedAt: at }).where(eq(schema.tenants.id, admin.tenantId));
    const input = { answers: [{ eventId: event.id, attending: true, adults: 1, children: 0 }] };

    await suspend(new Date());
    await expect(submitRsvp(db, guest.token, input, { now, ...NO_MAIL })).rejects.toBeInstanceOf(NotFoundError);
    expect(await responsesOf(guest.id)).toEqual([]);
    await suspend(null);
    await expect(submitRsvp(db, guest.token, input, { now, ...NO_MAIL })).resolves.toMatchObject({ guestId: guest.id });
  });

  it("rejects over-long free text", async () => {
    const { event, guest } = await publishedWithGuest(db);
    expect(
      await issuesOf(
        submitRsvp(
          db,
          guest.token,
          { answers: [{ eventId: event.id, attending: false, adults: 0, children: 0 }], message: "x".repeat(2001) },
          { now, ...NO_MAIL },
        ),
      ),
    ).toEqual([{ path: "message", message: "too_long" }]);
  });
});

describe("RSVP mail", () => {
  it("mails each active admin once per submit, in the wedding's default locale", async () => {
    const { admin, event, guest } = await publishedWithGuest(db, "jp");
    const second = await addMember(admin, "admin");
    const gone = await addMember(admin, "admin");
    await addMember(admin, "member");
    await db
      .update(schema.memberships)
      .set({ disabledAt: new Date() })
      .where(and(eq(schema.memberships.tenantId, admin.tenantId), eq(schema.memberships.userId, gone.userId)));
    const input = { answers: [{ eventId: event.id, attending: true, adults: 2, children: 0 }] };

    const first = await submitRsvp(db, guest.token, input, { now, ...MAIL });
    let rows = await outboxOf(admin.tenantId);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.dedupeKey).sort()).toEqual(
      [admin.userId, second.userId].map((u) => `rsvp:${guest.id}:${first.updatedAt.toISOString()}:${u}`).sort(),
    );
    expect(rows.every((r) => r.kind === "wedding.rsvpReceived")).toBe(true);
    expect(rows[0]!.subject).toContain("Lan様");
    expect(rows[0]!.bodyText).toContain("披露宴");
    expect(rows[0]!.bodyText).toContain(`${BASE}/rsvp`);

    await submitRsvp(db, guest.token, input, { now: new Date("2027-01-02T00:00:00Z"), ...MAIL });
    rows = await outboxOf(admin.tenantId);
    expect(rows).toHaveLength(4);
  });

  it("a vi wedding mails in Vietnamese", async () => {
    const { admin, event, guest } = await publishedWithGuest(db, "vn");
    await submitRsvp(
      db,
      guest.token,
      { answers: [{ eventId: event.id, attending: false, adults: 0, children: 0 }] },
      { now, ...MAIL },
    );
    const rows = await outboxOf(admin.tenantId);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.subject).toContain("Lan");
    expect(rows[0]!.bodyText).toContain("Tiệc cưới: không tham dự");
  });

  it("no mail when mailDomain is null", async () => {
    const { admin, event, guest } = await publishedWithGuest(db, "jp");
    await submitRsvp(
      db,
      guest.token,
      { answers: [{ eventId: event.id, attending: true, adults: 1, children: 0 }] },
      { now, ...NO_MAIL },
    );
    expect(await outboxOf(admin.tenantId)).toEqual([]);
  });
});

describe("RSVP mail daily limit", () => {
  const seed = (tenantId: string, n: number, hoursAgo = 0) =>
    db.insert(schema.emailOutbox).values(
      Array.from({ length: n }, () => ({
        tenantId,
        kind: "wedding.rsvpReceived",
        dedupeKey: randomUUID(),
        toAddress: "a@example.test",
        fromHeader: "f",
        replyTo: "r",
        subject: "s",
        bodyText: "b",
        createdAt: new Date(Date.now() - hoursAgo * 3_600_000),
      })),
    );
  const answer = async (capMail: boolean, seeded: number, hoursAgo = 0) => {
    const { admin, event, guest } = await publishedWithGuest(db, "vn");
    await addMember(admin, "admin");
    await seed(admin.tenantId, seeded, hoursAgo);
    const input = { answers: [{ eventId: event.id, attending: true, adults: 1, children: 0 }] };
    const out = await submitRsvp(db, guest.token, input, { now, ...MAIL, capMail });
    expect(await answersOf(guest.id)).toHaveLength(1);
    return { out, queued: (await outboxOf(admin.tenantId)).length - seeded, tenantId: admin.tenantId };
  };

  it("is 100 per workspace", () => {
    expect(RSVP_MAILS_PER_DAY).toBe(100);
  });

  it("saves the answer but queues nothing at the limit, and names the workspace", async () => {
    const r = await answer(true, RSVP_MAILS_PER_DAY);
    expect(r.queued).toBe(0);
    expect(r.out.cappedTenantId).toBe(r.tenantId);
  });

  it("queues only what is left under the limit", async () => {
    const r = await answer(true, RSVP_MAILS_PER_DAY - 1);
    expect(r.queued).toBe(1);
    expect(r.out.cappedTenantId).toBe(r.tenantId);
  });

  it("stops counting a mail after 24 hours", async () => {
    const r = await answer(true, RSVP_MAILS_PER_DAY, 25);
    expect(r.queued).toBe(2);
    expect(r.out.cappedTenantId).toBeUndefined();
  });

  it("has no limit unless the caller asks for one", async () => {
    const r = await answer(false, RSVP_MAILS_PER_DAY);
    expect(r.queued).toBe(2);
  });
});

describe("rsvpSummary", () => {
  it("counts per event, skipping revoked guests", async () => {
    const { admin, event, guest } = await publishedWithGuest(db);
    const viewer = await addMember(admin, "viewer");
    const declined = await createGuest(admin, { displayName: "D", eventIds: [event.id] });
    await createGuest(admin, { displayName: "P", eventIds: [event.id] });
    const revoked = await createGuest(admin, { displayName: "R", eventIds: [event.id] });
    const empty = await upsertEvent(admin, { kind: "vn_an_hoi", startsAt: new Date("2027-04-01T02:00:00Z") });
    await submitRsvp(
      db,
      guest.token,
      { answers: [{ eventId: event.id, attending: true, adults: 2, children: 1 }] },
      { now, ...NO_MAIL },
    );
    await submitRsvp(
      db,
      declined.token,
      { answers: [{ eventId: event.id, attending: false, adults: 0, children: 0 }] },
      { now, ...NO_MAIL },
    );
    await submitRsvp(
      db,
      revoked.token,
      { answers: [{ eventId: event.id, attending: true, adults: 1, children: 0 }] },
      { now, ...NO_MAIL },
    );
    await revokeGuest(admin, revoked.id);
    expect(await rsvpSummary(viewer)).toEqual([
      { eventId: empty.id, attending: 0, declined: 0, pending: 0, adults: 0, children: 0 },
      { eventId: event.id, attending: 1, declined: 1, pending: 1, adults: 2, children: 1 },
    ]);
  });

  it("ignores events that do not take RSVPs", async () => {
    const { admin, event } = await publishedWithGuest(db);
    const closed = await upsertEvent(admin, { kind: "vn_an_hoi", startsAt: new Date("2027-04-01T02:00:00Z"), rsvpEnabled: false });
    await createGuest(admin, { displayName: "X", eventIds: [closed.id] });
    expect(await rsvpSummary(admin)).toEqual([
      { eventId: event.id, attending: 0, declined: 0, pending: 1, adults: 0, children: 0 },
    ]);
  });
});

describe("rsvpAnsweredEvents", () => {
  it("maps guest id to the event ids they answered", async () => {
    const { admin, event, guest } = await publishedWithGuest(db);
    const other = await createGuest(admin, { displayName: "O", eventIds: [event.id] });
    await submitRsvp(
      db,
      guest.token,
      { answers: [{ eventId: event.id, attending: false, adults: 0, children: 0 }] },
      { now, ...NO_MAIL },
    );
    const viewer = await addMember(admin, "viewer");
    const map = await rsvpAnsweredEvents(viewer);
    expect(map.get(guest.id)).toEqual([event.id]);
    expect(map.has(other.id)).toBe(false);
  });
});

describe("RSVP reads across tenants", () => {
  it("rsvpSummary, rsvpAnsweredEvents and guestRsvpStatuses see only the caller's tenant", async () => {
    const a = await publishedWithGuest(db);
    const b = await publishedWithGuest(db);
    await submitRsvp(
      db,
      a.guest.token,
      { answers: [{ eventId: a.event.id, attending: true, adults: 2, children: 0 }] },
      { now, ...NO_MAIL },
    );
    await submitRsvp(
      db,
      b.guest.token,
      { answers: [{ eventId: b.event.id, attending: false, adults: 0, children: 0 }] },
      { now, ...NO_MAIL },
    );

    expect(await rsvpSummary(a.admin)).toEqual([
      { eventId: a.event.id, attending: 1, declined: 0, pending: 0, adults: 2, children: 0 },
    ]);
    expect(await rsvpSummary(b.admin)).toEqual([
      { eventId: b.event.id, attending: 0, declined: 1, pending: 0, adults: 0, children: 0 },
    ]);

    expect([...(await rsvpAnsweredEvents(a.admin))]).toEqual([[a.guest.id, [a.event.id]]]);
    expect([...(await rsvpAnsweredEvents(b.admin))]).toEqual([[b.guest.id, [b.event.id]]]);

    expect([...(await guestRsvpStatuses(a.admin))]).toEqual([[a.guest.id, "attending"]]);
    expect([...(await guestRsvpStatuses(b.admin))]).toEqual([[b.guest.id, "declined"]]);
  });
});
