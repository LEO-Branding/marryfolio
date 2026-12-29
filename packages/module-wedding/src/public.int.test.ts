import { randomUUID } from "node:crypto";
import { closeTestDb, testDb } from "@app/core/test";
import { eq, schema } from "@app/db";
import { afterAll, describe, expect, it } from "vitest";
import { upsertEvent } from "./events.js";
import { createGuest, revokeGuest } from "./guests.js";
import { findGuestInvitation, findPublishedBySlug, isPublishedWeddingImage } from "./public.js";
import { submitRsvp } from "./rsvp.js";
import { publishedWithGuest, weddingCtx } from "./test-support.js";
import { publish, saveContent, setTemplate, unpublish } from "./weddings.js";
import type { TenantContext } from "@app/core";

const db = testDb();
afterAll(closeTestDb);

const image = (ctxOrTenantId: TenantContext | string, id: string, purpose = "wedding.image") => ({
  id,
  tenantId: typeof ctxOrTenantId === "string" ? ctxOrTenantId : ctxOrTenantId.tenantId,
  purpose,
});

async function withShareImage(admin: TenantContext, fileId: string): Promise<void> {
  const { content } = (await setTemplate(admin, "vn-lich-son")) as { content: Record<string, unknown> };
  const share = content.share as Record<string, unknown>;
  await saveContent(admin, { ...content, share: { ...share, image: { fileId } } });
}

describe("findPublishedBySlug", () => {
  it("null for a draft, an unpublished wedding or a malformed slug", async () => {
    const { admin, wedding } = await weddingCtx(db);
    expect(await findPublishedBySlug(db, wedding.slug)).toBeNull();
    await upsertEvent(admin, { kind: "vn_tiec_cuoi", startsAt: new Date("2027-05-01T10:00:00Z") });
    await setTemplate(admin, "vn-lich-son");
    await publish(admin);
    expect(await findPublishedBySlug(db, wedding.slug)).not.toBeNull();
    await unpublish(admin);
    expect(await findPublishedBySlug(db, wedding.slug)).toBeNull();
    expect(await findPublishedBySlug(db, "../x")).toBeNull();
  });

  it("returns the wedding, the tenant time zone and only the events that are not family-only", async () => {
    const { admin, wedding, event } = await publishedWithGuest(db);
    await upsertEvent(admin, {
      kind: "vn_an_hoi",
      startsAt: new Date("2027-04-30T02:00:00Z"),
      familyOnly: true,
    });
    const found = await findPublishedBySlug(db, wedding.slug);
    expect(found?.wedding.id).toBe(wedding.id);
    expect(found?.timeZone).toBe("Asia/Ho_Chi_Minh");
    expect(found?.events.map((e) => e.id)).toEqual([event.id]);
  });
});

describe("findGuestInvitation", () => {
  it("the guest's invited events only (family-only included when invited) and whether they answered", async () => {
    const { admin, event, guest } = await publishedWithGuest(db);
    const family = await upsertEvent(admin, {
      kind: "vn_an_hoi",
      startsAt: new Date("2027-04-30T02:00:00Z"),
      familyOnly: true,
    });
    await upsertEvent(admin, { kind: "other", startsAt: new Date("2027-05-02T02:00:00Z") });
    const relative = await createGuest(admin, { displayName: "Cô Ba", eventIds: [family.id, event.id] });

    const plain = await findGuestInvitation(db, guest.token);
    expect(plain?.guest.id).toBe(guest.id);
    expect(plain?.events.map((e) => e.id)).toEqual([event.id]);
    expect(plain?.submitted).toBe(false);
    expect(plain?.timeZone).toBe("Asia/Ho_Chi_Minh");

    const fam = await findGuestInvitation(db, relative.token);
    expect(fam?.events.map((e) => e.id).sort()).toEqual([family.id, event.id].sort());

    await submitRsvp(
      db,
      guest.token,
      { answers: [{ eventId: event.id, attending: false, adults: 0, children: 0 }] },
      { now: new Date("2027-01-01T00:00:00Z"), mailDomain: null, baseUrl: "https://app.example.test" },
    );
    expect((await findGuestInvitation(db, guest.token))?.submitted).toBe(true);
  });

  it("null for an unknown, malformed or revoked token and for an unpublished wedding", async () => {
    const { admin, guest } = await publishedWithGuest(db);
    expect(await findGuestInvitation(db, "x".repeat(43))).toBeNull();
    expect(await findGuestInvitation(db, "not a token")).toBeNull();
    const other = await createGuest(admin, { displayName: "Huy", eventIds: [] });
    await revokeGuest(admin, other.id);
    expect(await findGuestInvitation(db, other.token)).toBeNull();
    await unpublish(admin);
    expect(await findGuestInvitation(db, guest.token)).toBeNull();
  });
});

describe("isPublishedWeddingImage", () => {
  it("true only for a wedding.image referenced in the published content of the file's own tenant", async () => {
    const { admin } = await weddingCtx(db);
    await upsertEvent(admin, { kind: "vn_tiec_cuoi", startsAt: new Date("2027-05-01T10:00:00Z") });
    const used = randomUUID();
    await withShareImage(admin, used);
    // Draft only: not public yet.
    expect(await isPublishedWeddingImage(db, image(admin, used))).toBe(false);
    await publish(admin);
    expect(await isPublishedWeddingImage(db, image(admin, used))).toBe(true);
    // Unreferenced image of the same tenant.
    expect(await isPublishedWeddingImage(db, image(admin, randomUUID()))).toBe(false);
    // Another purpose with a referenced id.
    expect(await isPublishedWeddingImage(db, image(admin, used, "core.import"))).toBe(false);

    // A newer draft referencing another image does not publish it.
    const later = randomUUID();
    await withShareImage(admin, later);
    expect(await isPublishedWeddingImage(db, image(admin, later))).toBe(false);

    await unpublish(admin);
    expect(await isPublishedWeddingImage(db, image(admin, used))).toBe(false);
  });

  it("another tenant's file id referenced in a published wedding stays private", async () => {
    const victim = await weddingCtx(db);
    const { admin } = await weddingCtx(db);
    await upsertEvent(admin, { kind: "vn_tiec_cuoi", startsAt: new Date("2027-05-01T10:00:00Z") });
    const victimFile = randomUUID();
    await withShareImage(admin, victimFile);
    await publish(admin);
    expect(await isPublishedWeddingImage(db, image(victim.admin, victimFile))).toBe(false);
  });
});

describe("suspended workspace", () => {
  it("serves no invitation, guest page or image until the suspension is lifted", async () => {
    const { admin, wedding, guest } = await publishedWithGuest(db);
    const fileId = randomUUID();
    await withShareImage(admin, fileId);
    await publish(admin);
    const suspend = (at: Date | null) =>
      db.update(schema.tenants).set({ suspendedAt: at }).where(eq(schema.tenants.id, admin.tenantId));
    const served = async () => [
      (await findPublishedBySlug(db, wedding.slug)) !== null,
      (await findGuestInvitation(db, guest.token)) !== null,
      await isPublishedWeddingImage(db, image(admin, fileId)),
    ];

    await suspend(new Date());
    expect(await served()).toEqual([false, false, false]);
    await suspend(null);
    expect(await served()).toEqual([true, true, true]);
  });
});
