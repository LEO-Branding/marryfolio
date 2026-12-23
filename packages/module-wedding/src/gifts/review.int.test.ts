import { randomUUID } from "node:crypto";
import { ForbiddenError, InvalidStateError, NotFoundError, type TenantContext } from "@app/core";
import { addMember, closeTestDb, testDb } from "@app/core/test";
import { eq, schema } from "@app/db";
import { afterAll, describe, expect, it } from "vitest";
import { createGuest } from "../guests.js";
import { weddingCtx } from "../test-support.js";
import { createGiftEntry, getGiftEntry } from "./entries.js";
import { listReviewQueue, resolveReviewItem } from "./review.js";
import { giftSummary } from "./summary.js";

const db = testDb();
afterAll(closeTestDb);

/** An imported entry waiting for review, inserted directly with its own batch. */
async function importedEntry(
  ctx: TenantContext,
  o: { guestId?: string | null; bankNote?: string; payerName?: string; status?: string } = {},
) {
  const [w] = await db.select().from(schema.weddings).where(eq(schema.weddings.tenantId, ctx.tenantId));
  const [batch] = await db
    .insert(schema.giftImportBatches)
    .values({ tenantId: ctx.tenantId, weddingId: w!.id, fileName: "sk.csv", rowCount: 1 })
    .returning();
  const [e] = await db
    .insert(schema.giftEntries)
    .values({
      tenantId: ctx.tenantId,
      weddingId: w!.id,
      guestId: o.guestId ?? null,
      amount: 100000,
      currency: "VND",
      method: "transfer",
      side: "both",
      source: "import",
      importBatchId: batch!.id,
      status: o.status ?? "needs_review",
      bankNote: o.bankNote ?? null,
      payerName: o.payerName ?? null,
      externalRef: randomUUID(),
    })
    .returning();
  return e!;
}

describe("review queue", () => {
  it("lists needs_review entries with a re-derived match and a suggestion", async () => {
    const { admin } = await weddingCtx(db);
    const a = await createGuest(admin, { displayName: "Nguyễn Văn Hùng", side: "groom", eventIds: [] });
    const b = await createGuest(admin, { displayName: "Chị B", side: "bride", eventIds: [] });
    const byName = await importedEntry(admin, { payerName: "NGUYEN VAN HUNG", bankNote: "chuc mung" });
    const byCode = await importedEntry(admin, { guestId: b.id, bankNote: `mung cuoi ${b.inviteCode}x` });
    await importedEntry(admin, { status: "confirmed" });
    const queue = await listReviewQueue(admin);
    expect(queue).toHaveLength(2);
    const n = queue.find((q) => q.id === byName.id)!;
    expect(n.match).toEqual({ kind: "none" });
    expect(n.suggestion).toEqual({ guestId: a.id, guestName: "Nguyễn Văn Hùng", by: "name" });
    const c = queue.find((q) => q.id === byCode.id)!;
    expect(c.suggestion).toEqual({ guestId: b.id, guestName: "Chị B", by: "code" });
    expect(c.match).toMatchObject({ kind: "suggested", code: b.inviteCode });
  });

  it("assign confirms with the guest and its side, manual match", async () => {
    const { admin } = await weddingCtx(db);
    const bride = await createGuest(admin, { displayName: "Chị B", side: "bride", eventIds: [] });
    const both = await createGuest(admin, { displayName: "Bác C", side: "both", eventIds: [] });
    const e1 = await importedEntry(admin);
    const r1 = await resolveReviewItem(admin, e1.id, { kind: "assign", guestId: bride.id });
    expect(r1).toMatchObject({ guestId: bride.id, status: "confirmed", matchedBy: "manual", side: "bride" });
    const e2 = await importedEntry(admin);
    await resolveReviewItem(admin, e2.id, { kind: "assign", guestId: both.id });
    expect((await getGiftEntry(admin, e2.id)).side).toBe("both");
    expect(await listReviewQueue(admin)).toEqual([]);
  });

  it("assign to a foreign tenant's guest is NotFound and leaves the entry untouched", async () => {
    const { admin } = await weddingCtx(db);
    const other = await weddingCtx(db);
    const foreign = await createGuest(other.admin, { displayName: "X", side: "groom", eventIds: [] });
    const e = await importedEntry(admin);
    await expect(resolveReviewItem(admin, e.id, { kind: "assign", guestId: foreign.id })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(resolveReviewItem(admin, e.id, { kind: "assign", guestId: "nope" })).rejects.toBeInstanceOf(NotFoundError);
    expect((await getGiftEntry(admin, e.id)).status).toBe("needs_review");
  });

  it("ignore then reopen round-trips; reopen is for import entries only", async () => {
    const { admin } = await weddingCtx(db);
    const e = await importedEntry(admin);
    expect((await resolveReviewItem(admin, e.id, { kind: "ignore" })).status).toBe("ignored");
    expect((await resolveReviewItem(admin, e.id, { kind: "reopen" })).status).toBe("needs_review");
    await expect(resolveReviewItem(admin, e.id, { kind: "reopen" })).rejects.toBeInstanceOf(InvalidStateError);
    const manual = await createGiftEntry(admin, { amount: 5, method: "cash" });
    await expect(resolveReviewItem(admin, manual.id, { kind: "reopen" })).rejects.toBeInstanceOf(InvalidStateError);
    await expect(resolveReviewItem(admin, manual.id, { kind: "ignore" })).rejects.toBeInstanceOf(InvalidStateError);
  });

  it("confirm keeps the linked guest (manual) or stays unlinked for an unknown giver", async () => {
    const { admin } = await weddingCtx(db);
    const guest = await createGuest(admin, { displayName: "Anh A", side: "groom", eventIds: [] });
    const unknown = await importedEntry(admin);
    const r = await resolveReviewItem(admin, unknown.id, { kind: "confirm" });
    expect(r).toMatchObject({ status: "confirmed", guestId: null, matchedBy: null });
    const linked = await importedEntry(admin, { guestId: guest.id });
    expect(await resolveReviewItem(admin, linked.id, { kind: "confirm" })).toMatchObject({
      status: "confirmed",
      guestId: guest.id,
      matchedBy: "manual",
    });
  });

  it("unknown drops a suggested guest, keeps the side and counts as an unknown giver", async () => {
    const { admin } = await weddingCtx(db);
    const guest = await createGuest(admin, { displayName: "Anh A", side: "groom", eventIds: [] });
    const suggested = await importedEntry(admin, { guestId: guest.id, bankNote: `mung cuoi ${guest.inviteCode}x` });
    const r = await resolveReviewItem(admin, suggested.id, { kind: "unknown" });
    expect(r).toMatchObject({ status: "confirmed", guestId: null, matchedBy: null, side: "both" });
    expect((await giftSummary(admin)).unknownGiver).toEqual({ VND: 100000 });
    expect((await giftSummary(admin)).overall.totals).toEqual({ VND: 100000 });
    await expect(resolveReviewItem(admin, suggested.id, { kind: "unknown" })).rejects.toBeInstanceOf(InvalidStateError);
    const audit = await db.select().from(schema.auditEvents).where(eq(schema.auditEvents.targetId, suggested.id));
    expect(audit.find((a) => a.action === "gift.review")!.summary).toEqual({ kind: "unknown" });
  });

  it("writes an audit event and rejects a viewer", async () => {
    const { admin } = await weddingCtx(db);
    const viewer = await addMember(admin, "viewer");
    const e = await importedEntry(admin);
    await expect(listReviewQueue(viewer)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(resolveReviewItem(viewer, e.id, { kind: "ignore" })).rejects.toBeInstanceOf(ForbiddenError);
    await resolveReviewItem(admin, e.id, { kind: "ignore" });
    const rows = await db.select().from(schema.auditEvents).where(eq(schema.auditEvents.targetId, e.id));
    expect(rows.map((r) => r.action)).toContain("gift.review");
    expect(rows.find((r) => r.action === "gift.review")!.summary).toEqual({ kind: "ignore" });
  });
});
