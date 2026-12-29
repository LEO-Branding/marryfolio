import { ForbiddenError, NotFoundError } from "@app/core";
import { addMember, closeTestDb, testDb } from "@app/core/test";
import { schema, eq } from "@app/db";
import { afterAll, describe, expect, it } from "vitest";
import { upsertEvent } from "../events.js";
import { createGuest, revokeGuest, rotateGuestToken } from "../guests.js";
import { publishedWithGuest, weddingCtx } from "../test-support.js";
import { unpublish } from "../weddings.js";
import { loadPrintSource } from "./source.js";

const db = testDb();
afterAll(closeTestDb);

describe("loadPrintSource", () => {
  it("gives the admin the published wedding, its events and each live guest with invited events", async () => {
    const { admin, wedding, event, guest } = await publishedWithGuest(db);
    const other = await upsertEvent(admin, { kind: "vn_an_hoi", startsAt: new Date("2027-04-01T03:00:00Z") });
    const uninvited = await createGuest(admin, { displayName: "Bình", eventIds: [] });
    const src = await loadPrintSource(admin);
    if (src.kind !== "ok") throw new Error("expected ok");
    expect(src.wedding.id).toBe(wedding.id);
    expect(src.timeZone).toBe(admin.timezone);
    expect(src.events.map((e) => e.id).sort()).toEqual([event.id, other.id].sort());
    expect(src.guests.map((g) => [g.id, g.eventIds])).toEqual([
      [guest.id, [event.id]],
      [uninvited.id, []],
    ]);
    expect(src.guests[0]!.token).toBe(guest.token);
    expect(src.guests[0]!.inviteCode).toMatch(/^[2-9A-HJKMNP-TV-Z]{5}$/);
  });

  it("is couple-only: member and viewer are forbidden", async () => {
    const { admin } = await publishedWithGuest(db);
    for (const role of ["member", "viewer"]) {
      const ctx = await addMember(admin, role);
      await expect(loadPrintSource(ctx)).rejects.toBeInstanceOf(ForbiddenError);
    }
  });

  it("needs guests.printSets, for the list and for one guest, before looking at the input", async () => {
    const { admin, guest } = await publishedWithGuest(db);
    const ctx = { ...admin, entitlements: { has: async () => false } };
    for (const opts of [{}, { guestId: guest.id }, { guestId: "../x" }]) {
      await expect(loadPrintSource(ctx, opts)).rejects.toMatchObject({ code: "feature_not_in_plan" });
    }
  });

  it("gives a member the role refusal, not the plan one", async () => {
    const { admin } = await publishedWithGuest(db);
    const member = await addMember(admin, "member");
    const ctx = { ...member, entitlements: { has: async () => false } };
    await expect(loadPrintSource(ctx)).rejects.toMatchObject({ code: "forbidden" });
  });

  it("never prints a revoked guest; one revoked guest by id is not found", async () => {
    const { admin, guest } = await publishedWithGuest(db);
    await revokeGuest(admin, guest.id);
    const src = await loadPrintSource(admin);
    expect(src.kind === "ok" && src.guests).toEqual([]);
    await expect(loadPrintSource(admin, { guestId: guest.id })).rejects.toBeInstanceOf(NotFoundError);
  });

  it("one guest by id carries the current token after a rotation", async () => {
    const { admin, guest } = await publishedWithGuest(db);
    await createGuest(admin, { displayName: "Khác", eventIds: [] });
    const token = await rotateGuestToken(admin, guest.id);
    const src = await loadPrintSource(admin, { guestId: guest.id });
    if (src.kind !== "ok") throw new Error("expected ok");
    expect(src.guests.map((g) => [g.id, g.token])).toEqual([[guest.id, token]]);
  });

  it("passes the invite code through", async () => {
    const { admin, guest } = await publishedWithGuest(db);
    await db.update(schema.guests).set({ inviteCode: "K7M4Q" }).where(eq(schema.guests.id, guest.id));
    const src = await loadPrintSource(admin, { guestId: guest.id });
    expect(src.kind === "ok" && src.guests[0]!.inviteCode).toBe("K7M4Q");
  });

  it("not_published before publishing and after unpublishing", async () => {
    const { admin } = await weddingCtx(db);
    expect(await loadPrintSource(admin)).toEqual({ kind: "not_published" });
    const pub = await publishedWithGuest(db);
    await unpublish(pub.admin);
    expect(await loadPrintSource(pub.admin)).toEqual({ kind: "not_published" });
  });

  it("a malformed id or another tenant's guest is not found", async () => {
    const { admin } = await publishedWithGuest(db);
    const other = await publishedWithGuest(db);
    await expect(loadPrintSource(admin, { guestId: "../x" })).rejects.toBeInstanceOf(NotFoundError);
    await expect(loadPrintSource(admin, { guestId: other.guest.id })).rejects.toBeInstanceOf(NotFoundError);
  });
});
