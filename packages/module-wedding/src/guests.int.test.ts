import { and, eq, schema } from "@app/db";
import { ForbiddenError, NotFoundError, ValidationError, type ModuleDefinition } from "@app/core";
import { addMember, closeTestDb, testDb } from "@app/core/test";
import { afterAll, describe, expect, it } from "vitest";
import { upsertEvent } from "./events.js";
import { INVITE_CODE_ALPHABET } from "./invite-code.js";
import { weddingModules } from "./module.js";
import {
  assignMissingInviteCodes,
  createGuest,
  findGuestByInviteCode,
  findGuestByToken,
  getGuest,
  listGuests,
  revokeGuest,
  rotateGuestToken,
  updateGuest,
} from "./guests.js";
import { guestRsvpStatuses, submitRsvp } from "./rsvp.js";
import { publishedWithGuest, weddingCtx } from "./test-support.js";
import { newGuestToken } from "./token.js";
import { unpublish } from "./weddings.js";

const db = testDb();
afterAll(closeTestDb);

const at = new Date("2027-05-01T10:00:00Z");

describe("newGuestToken", () => {
  it("is 43 base64url chars and never repeats", () => {
    const tokens = new Set(Array.from({ length: 50 }, newGuestToken));
    expect(tokens.size).toBe(50);
    for (const t of tokens) expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});

describe("guests", () => {
  it("a viewer cannot create a guest", async () => {
    const { admin } = await weddingCtx(db);
    const viewer = await addMember(admin, "viewer");
    await expect(createGuest(viewer, { displayName: "X", eventIds: [] })).rejects.toBeInstanceOf(ForbiddenError);
    expect(await listGuests(viewer)).toEqual([]);
  });

  it("a member creates and updates guests; eventIds replace the invitations", async () => {
    const { admin } = await weddingCtx(db);
    const member = await addMember(admin, "member");
    const a = await upsertEvent(admin, { kind: "vn_an_hoi", startsAt: at });
    const b = await upsertEvent(admin, { kind: "vn_tiec_cuoi", startsAt: at });
    const g = await createGuest(member, {
      displayName: " Nguyễn Văn A ",
      honorific: "anh",
      side: "groom",
      groupLabel: "Bạn đại học",
      partyCap: 2,
      locale: "ja",
      eventIds: [a.id, a.id],
    });
    expect(g).toMatchObject({
      displayName: "Nguyễn Văn A",
      honorific: "anh",
      side: "groom",
      groupLabel: "Bạn đại học",
      partyCap: 2,
      locale: "ja",
      revokedAt: null,
      eventIds: [a.id],
    });
    expect(g.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const u = await updateGuest(member, g.id, { displayName: "B", eventIds: [b.id] });
    expect(u).toMatchObject({ displayName: "B", side: "both", partyCap: 1, locale: null, eventIds: [b.id] });
    expect((await getGuest(member, g.id)).eventIds).toEqual([b.id]);
    expect((await listGuests(member)).map((x) => x.id)).toEqual([g.id]);
  });

  it("rejects an event of another tenant, a bad side, cap and empty name", async () => {
    const a = await weddingCtx(db);
    const b = await weddingCtx(db);
    const foreign = await upsertEvent(b.admin, { kind: "vn_tiec_cuoi", startsAt: at });
    const err = await createGuest(a.admin, {
      displayName: " ",
      side: "left" as "both",
      partyCap: 0,
      eventIds: [foreign.id],
    }).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ValidationError);
    expect((err as ValidationError).issues).toEqual([
      { path: "displayName", message: "required" },
      { path: "side", message: "invalid" },
      { path: "partyCap", message: "invalid" },
      { path: "eventIds", message: "unknown_event" },
    ]);
  });

  it("tenant A cannot read or change tenant B's guest", async () => {
    const a = await publishedWithGuest(db);
    const b = await weddingCtx(db);
    await expect(getGuest(b.admin, a.guest.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(updateGuest(b.admin, a.guest.id, { displayName: "x", eventIds: [] })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(revokeGuest(b.admin, a.guest.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(rotateGuestToken(b.admin, a.guest.id)).rejects.toBeInstanceOf(NotFoundError);
    expect(await listGuests(b.admin)).toEqual([]);
  });

  it("dropping an event from a guest removes that event's answer", async () => {
    const { admin, event, guest } = await publishedWithGuest(db);
    const now = new Date("2027-01-01T00:00:00Z");
    await submitRsvp(
      db,
      guest.token,
      { answers: [{ eventId: event.id, attending: true, adults: 1, children: 0 }] },
      { now, mailDomain: null, baseUrl: "https://app.example.test" },
    );
    await updateGuest(admin, guest.id, { displayName: guest.displayName, eventIds: [] });
    const rows = await db
      .select()
      .from(schema.rsvpEventAnswers)
      .where(eq(schema.rsvpEventAnswers.guestId, guest.id));
    expect(rows).toEqual([]);
  });
});

describe("token visibility", () => {
  it("a viewer reads guests without the token; admin and member get it", async () => {
    const { admin, guest } = await publishedWithGuest(db);
    const member = await addMember(admin, "member");
    const viewer = await addMember(admin, "viewer");
    for (const ctx of [admin, member]) {
      expect((await listGuests(ctx))[0]?.token).toBe(guest.token);
      expect((await getGuest(ctx, guest.id)).token).toBe(guest.token);
    }
    const listed = (await listGuests(viewer))[0]!;
    expect(listed.displayName).toBe("Lan");
    expect(Object.hasOwn(listed, "token")).toBe(false);
    expect(Object.hasOwn(await getGuest(viewer, guest.id), "token")).toBe(false);
  });
});

describe("guestRsvpStatuses", () => {
  it("attending when any event is accepted, declined when all are refused, absent when unanswered", async () => {
    const { admin, event, guest } = await publishedWithGuest(db);
    const other = await createGuest(admin, { displayName: "Khác", eventIds: [event.id] });
    const silent = await createGuest(admin, { displayName: "Im", eventIds: [event.id] });
    const opts = { now: new Date("2027-01-01T00:00:00Z"), mailDomain: null, baseUrl: "https://app.example.test" };
    await submitRsvp(db, guest.token, { answers: [{ eventId: event.id, attending: true, adults: 1, children: 0 }] }, opts);
    await submitRsvp(db, other.token, { answers: [{ eventId: event.id, attending: false, adults: 0, children: 0 }] }, opts);
    const statuses = await guestRsvpStatuses(admin);
    expect(statuses.get(guest.id)).toBe("attending");
    expect(statuses.get(other.id)).toBe("declined");
    expect(statuses.has(silent.id)).toBe(false);
  });
});

describe("findGuestByToken", () => {
  it("finds the guest and wedding of a published wedding", async () => {
    const { guest, wedding } = await publishedWithGuest(db);
    const found = await findGuestByToken(db, guest.token);
    expect(found?.guest.id).toBe(guest.id);
    expect(found?.wedding.id).toBe(wedding.id);
  });

  it("is null for an unknown or malformed token", async () => {
    expect(await findGuestByToken(db, newGuestToken())).toBeNull();
    expect(await findGuestByToken(db, "short")).toBeNull();
    expect(await findGuestByToken(db, "")).toBeNull();
  });

  it("is null for a revoked guest", async () => {
    const { admin, guest } = await publishedWithGuest(db);
    await revokeGuest(admin, guest.id);
    expect(await findGuestByToken(db, guest.token)).toBeNull();
  });

  it("is null while the wedding is unpublished", async () => {
    const { admin, guest } = await publishedWithGuest(db);
    await unpublish(admin);
    expect(await findGuestByToken(db, guest.token)).toBeNull();
  });

  it("is null for a never-published wedding", async () => {
    const { admin } = await weddingCtx(db);
    const g = await createGuest(admin, { displayName: "X", eventIds: [] });
    expect(await findGuestByToken(db, g.token)).toBeNull();
  });

  it("rotateGuestToken invalidates the old token", async () => {
    const { admin, guest } = await publishedWithGuest(db);
    const fresh = await rotateGuestToken(admin, guest.id);
    expect(fresh).not.toBe(guest.token);
    expect(await findGuestByToken(db, guest.token)).toBeNull();
    expect((await findGuestByToken(db, fresh))?.guest.id).toBe(guest.id);
  });
});

const CODE_RE = new RegExp(`^[${INVITE_CODE_ALPHABET}]{5}$`);

describe("invite codes", () => {
  it("createGuest assigns a code from the alphabet", async () => {
    const { admin } = await weddingCtx(db);
    const g = await createGuest(admin, { displayName: "A", eventIds: [] });
    expect(g.inviteCode).toMatch(CODE_RE);
  });

  it("30 parallel createGuest calls give 30 distinct codes", async () => {
    const { admin } = await weddingCtx(db);
    const made = await Promise.all(
      Array.from({ length: 30 }, (_, i) => createGuest(admin, { displayName: `G${i}`, eventIds: [] })),
    );
    expect(new Set(made.map((g) => g.inviteCode)).size).toBe(30);
  });

  it("a guests import gives each row its own code", async () => {
    const { admin } = await weddingCtx(db);
    const modules: readonly ModuleDefinition<string>[] = weddingModules;
    const def = modules.flatMap((m) => m.imports ?? []).find((i) => i.id === "guests.create")!;
    const rows = ["Một", "Hai", "Ba"].map((name) => ({
      name,
      honorific: "",
      side: "both",
      group: null,
      party: 1,
      locale: null,
    }));
    await db.transaction((tx) => def.commit({ ...admin, db: tx }, rows));
    const codes = (await listGuests(admin)).map((g) => g.inviteCode);
    expect(new Set(codes).size).toBe(3);
    for (const c of codes) expect(c).toMatch(CODE_RE);
  });

  it("assignMissingInviteCodes backfills once", async () => {
    const { admin } = await weddingCtx(db);
    const g = await createGuest(admin, { displayName: "A", eventIds: [] });
    await db
      .update(schema.guests)
      .set({ inviteCode: null })
      .where(and(eq(schema.guests.tenantId, admin.tenantId), eq(schema.guests.id, g.id)));
    expect(await assignMissingInviteCodes(admin)).toBe(1);
    expect((await getGuest(admin, g.id)).inviteCode).toMatch(CODE_RE);
    expect(await assignMissingInviteCodes(admin)).toBe(0);
  });

  it("a viewer cannot assign codes", async () => {
    const { admin } = await weddingCtx(db);
    const viewer = await addMember(admin, "viewer");
    await expect(assignMissingInviteCodes(viewer)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("findGuestByInviteCode normalizes input, stays in the tenant and never throws", async () => {
    const a = await weddingCtx(db);
    const b = await weddingCtx(db);
    const ga = await createGuest(a.admin, { displayName: "A", eventIds: [] });
    const gb = await createGuest(b.admin, { displayName: "B", eventIds: [] });
    expect((await findGuestByInviteCode(a.admin, "  " + ga.inviteCode!.toLowerCase()))?.id).toBe(ga.id);
    expect(await findGuestByInviteCode(a.admin, gb.inviteCode!)).toBeNull();
    expect(await findGuestByInviteCode(a.admin, "!!??")).toBeNull();
    await revokeGuest(a.admin, ga.id);
    expect((await findGuestByInviteCode(a.admin, ga.inviteCode!))?.id).toBe(ga.id);
  });
});
