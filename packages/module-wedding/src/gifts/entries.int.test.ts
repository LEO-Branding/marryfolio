import { and, eq, schema } from "@app/db";
import { ForbiddenError, InvalidStateError, NotFoundError, ValidationError } from "@app/core";
import { addMember, closeTestDb, testDb } from "@app/core/test";
import { afterAll, describe, expect, it } from "vitest";
import { createGuest } from "../guests.js";
import { weddingCtx } from "../test-support.js";
import { createGiftEntry, deleteGiftEntry, getGiftEntry, listGiftEntries, updateGiftEntry } from "./entries.js";

const db = testDb();
afterAll(closeTestDb);

const validationPaths = async (p: Promise<unknown>) => {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(ValidationError);
  return (err as ValidationError).issues.map((i) => i.path);
};

describe("gift entries", () => {
  it("create with a guest copies its side and records a manual match", async () => {
    const { admin } = await weddingCtx(db);
    const guest = await createGuest(admin, { displayName: "Anh A", side: "groom", eventIds: [] });
    const e = await createGiftEntry(admin, { guestId: guest.id, amount: 500000, method: "cash" });
    expect(e).toMatchObject({
      guestId: guest.id,
      side: "groom",
      matchedBy: "manual",
      source: "manual",
      status: "confirmed",
      currency: "VND",
      importBatchId: null,
    });
    const view = await getGiftEntry(admin, e.id);
    expect(view).toMatchObject({ guestName: "Anh A", guestCode: guest.inviteCode, guestSide: "groom" });
  });

  it("create without a guest defaults currency to the wedding's and side to both", async () => {
    const { admin } = await weddingCtx(db, "jp");
    const e = await createGiftEntry(admin, { amount: 30000, method: "other", receivedOn: "2027-05-01", note: " hi " });
    expect(e).toMatchObject({ currency: "JPY", side: "both", matchedBy: null, guestId: null, note: "hi" });
    expect(e.receivedOn).toBe("2027-05-01");
  });

  it("rejects bad amounts, currency, dates and long text", async () => {
    const { admin } = await weddingCtx(db);
    for (const amount of [0, -5, 1.5, 2e12]) {
      expect(await validationPaths(createGiftEntry(admin, { amount, method: "cash" }))).toContain("amount");
    }
    expect(await validationPaths(createGiftEntry(admin, { amount: 1, currency: "vnd", method: "cash" }))).toContain(
      "currency",
    );
    expect(
      await validationPaths(createGiftEntry(admin, { amount: 1, method: "cash", receivedOn: "2027-02-30" })),
    ).toContain("receivedOn");
    expect(
      await validationPaths(createGiftEntry(admin, { amount: 1, method: "cash", note: "x".repeat(501) })),
    ).toContain("note");
    expect(
      await validationPaths(createGiftEntry(admin, { amount: 1, method: "cash", payerName: "x".repeat(201) })),
    ).toContain("payerName");
    expect(await validationPaths(createGiftEntry(admin, { amount: 1, method: "card" as never }))).toContain("method");
  });

  it("a guest of another tenant is NotFound", async () => {
    const { admin } = await weddingCtx(db);
    const other = await weddingCtx(db);
    const foreign = await createGuest(other.admin, { displayName: "Z", eventIds: [] });
    await expect(createGiftEntry(admin, { guestId: foreign.id, amount: 1, method: "cash" })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(createGiftEntry(admin, { guestId: "nope", amount: 1, method: "cash" })).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it("a viewer cannot read or write; a member can create", async () => {
    const { admin } = await weddingCtx(db);
    const viewer = await addMember(admin, "viewer");
    const member = await addMember(admin, "member");
    await expect(listGiftEntries(viewer)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(createGiftEntry(viewer, { amount: 1, method: "cash" })).rejects.toBeInstanceOf(ForbiddenError);
    const e = await createGiftEntry(member, { amount: 1, method: "cash" });
    expect(e.tenantId).toBe(admin.tenantId);
  });

  it("getGiftEntry of another tenant's entry is NotFound", async () => {
    const { admin } = await weddingCtx(db);
    const other = await weddingCtx(db);
    const e = await createGiftEntry(other.admin, { amount: 1, method: "cash" });
    await expect(getGiftEntry(admin, e.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(getGiftEntry(admin, "nope")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("deletes a manual entry and audits it without names or notes", async () => {
    const { admin } = await weddingCtx(db);
    const e = await createGiftEntry(admin, { amount: 7, method: "cash", note: "secret note" });
    await deleteGiftEntry(admin, e.id);
    await expect(getGiftEntry(admin, e.id)).rejects.toBeInstanceOf(NotFoundError);
    const rows = await db
      .select()
      .from(schema.auditEvents)
      .where(and(eq(schema.auditEvents.tenantId, admin.tenantId), eq(schema.auditEvents.action, "gift.delete")));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.targetId).toBe(e.id);
    expect(JSON.stringify(rows[0])).not.toContain("secret note");
  });

  it("lists newest first, filtered by status, guest and batch", async () => {
    const { admin } = await weddingCtx(db);
    const guest = await createGuest(admin, { displayName: "G", eventIds: [] });
    const a = await createGiftEntry(admin, { amount: 1, method: "cash", receivedOn: "2027-01-01" });
    const b = await createGiftEntry(admin, { amount: 2, method: "cash", receivedOn: "2027-02-01", guestId: guest.id });
    const c = await createGiftEntry(admin, { amount: 3, method: "cash" });
    expect((await listGiftEntries(admin)).map((x) => x.id)).toEqual([b.id, a.id, c.id]);
    await db
      .update(schema.giftEntries)
      .set({ status: "needs_review" })
      .where(and(eq(schema.giftEntries.tenantId, admin.tenantId), eq(schema.giftEntries.id, a.id)));
    expect((await listGiftEntries(admin, { status: "needs_review" })).map((x) => x.id)).toEqual([a.id]);
    expect((await listGiftEntries(admin, { status: "confirmed" })).map((x) => x.id)).toEqual([b.id, c.id]);
    expect((await listGiftEntries(admin, { guestId: guest.id })).map((x) => x.id)).toEqual([b.id]);
    expect(await listGiftEntries(admin, { batchId: "00000000-0000-4000-8000-000000000000" })).toEqual([]);
  });

  it("update clears or sets the guest together with matchedBy", async () => {
    const { admin } = await weddingCtx(db);
    const guest = await createGuest(admin, { displayName: "G", eventIds: [] });
    const e = await createGiftEntry(admin, { guestId: guest.id, amount: 5, method: "cash" });
    const cleared = await updateGiftEntry(admin, e.id, { guestId: null, amount: 5, method: "cash" });
    expect(cleared).toMatchObject({ guestId: null, matchedBy: null });
    const set = await updateGiftEntry(admin, e.id, { guestId: guest.id, amount: 9, method: "transfer" });
    expect(set).toMatchObject({ guestId: guest.id, matchedBy: "manual", amount: 9, method: "transfer" });
    await expect(updateGiftEntry(admin, "nope", { amount: 1, method: "cash" })).rejects.toBeInstanceOf(NotFoundError);
  });

  it("imported entries keep amount and currency, cannot be deleted, but can be re-assigned", async () => {
    const { admin } = await weddingCtx(db);
    const guest = await createGuest(admin, { displayName: "G", eventIds: [] });
    const [wedding] = await db.select().from(schema.weddings).where(eq(schema.weddings.tenantId, admin.tenantId));
    const [batch] = await db
      .insert(schema.giftImportBatches)
      .values({ tenantId: admin.tenantId, weddingId: wedding!.id, fileName: "s.csv" })
      .returning();
    const [row] = await db
      .insert(schema.giftEntries)
      .values({
        tenantId: admin.tenantId,
        weddingId: wedding!.id,
        amount: 100000,
        currency: "VND",
        method: "transfer",
        source: "import",
        importBatchId: batch!.id,
        status: "needs_review",
      })
      .returning();
    expect(await validationPaths(updateGiftEntry(admin, row!.id, { amount: 1, method: "transfer" }))).toContain(
      "amount",
    );
    expect(
      await validationPaths(updateGiftEntry(admin, row!.id, { amount: 100000, currency: "JPY", method: "transfer" })),
    ).toContain("amount");
    const ok = await updateGiftEntry(admin, row!.id, { guestId: guest.id, amount: 100000, method: "transfer" });
    expect(ok).toMatchObject({ guestId: guest.id, matchedBy: "manual", source: "import", amount: 100000 });
    await expect(deleteGiftEntry(admin, row!.id)).rejects.toMatchObject({ code: "gift_imported" });
    await expect(deleteGiftEntry(admin, row!.id)).rejects.toBeInstanceOf(InvalidStateError);
  });
});
