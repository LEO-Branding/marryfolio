import { and, eq, schema } from "@app/db";
import { closeTestDb, testDb } from "@app/core/test";
import { afterAll, describe, expect, it } from "vitest";
import { createGuest } from "./guests.js";
import { upsertEvent, deleteEvent } from "./events.js";
import { weddingCtx } from "./test-support.js";

// Contract tests for the phase-2 tables (migration 0005): the feature modules build on these constraints.
const db = testDb();
afterAll(closeTestDb);

const at = new Date("2027-05-01T10:00:00Z");

// drizzle wraps the driver error; the constraint name sits on the cause.
async function constraintOf(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
  } catch (e) {
    const cause = (e as { cause?: { constraint_name?: string } }).cause;
    return cause?.constraint_name ?? (e as { constraint_name?: string }).constraint_name;
  }
  throw new Error("expected a constraint violation");
}

describe("weddings.currency", () => {
  it("follows the market", async () => {
    const vn = await weddingCtx(db, "vn");
    const jp = await weddingCtx(db, "jp");
    expect(vn.wedding.currency).toBe("VND");
    expect(jp.wedding.currency).toBe("JPY");
  });
});

describe("guests.invite_code", () => {
  it("accepts the unambiguous alphabet, rejects ambiguous characters, is unique per tenant", async () => {
    const { admin } = await weddingCtx(db);
    const a = await createGuest(admin, { displayName: "A", eventIds: [] });
    const b = await createGuest(admin, { displayName: "B", eventIds: [] });
    const g = schema.guests;
    const setCode = (id: string, code: string | null) =>
      admin.db.update(g).set({ inviteCode: code }).where(and(eq(g.tenantId, admin.tenantId), eq(g.id, id)));

    await setCode(a.id, "K7M2Q");
    // Two guests without a code are fine.
    await setCode(b.id, null);
    for (const bad of ["K7M2O", "K7M21", "k7m2q", "K7I2Q", "ABC", "ABCDEFGHJKM"]) {
      expect(await constraintOf(setCode(b.id, bad))).toBe("guests_invite_code_check");
    }
    expect(await constraintOf(setCode(b.id, "K7M2Q"))).toBe("guests_tenant_invite_code");

    // Another tenant may reuse the code.
    const other = await weddingCtx(db);
    const c = await createGuest(other.admin, { displayName: "C", eventIds: [] });
    await other.admin.db
      .update(g)
      .set({ inviteCode: "K7M2Q" })
      .where(and(eq(g.tenantId, other.admin.tenantId), eq(g.id, c.id)));
  });
});

describe("schedule_items", () => {
  it("rejects ends before starts and goes away with its event", async () => {
    const { admin, wedding } = await weddingCtx(db);
    const event = await upsertEvent(admin, { kind: "vn_tiec_cuoi", startsAt: at });
    const s = schema.scheduleItems;
    const base = { tenantId: admin.tenantId, weddingId: wedding.id, title: "Đón dâu", startsAt: at };
    expect(
      await constraintOf(admin.db.insert(s).values({ ...base, endsAt: new Date(at.getTime() - 60_000) })),
    ).toBe("schedule_items_ends_check");
    await admin.db.insert(s).values({ ...base, eventId: event.id });
    await admin.db.insert(s).values({ ...base, title: "Trang điểm" });

    await deleteEvent(admin, event.id);
    const left = await admin.db.select({ title: s.title }).from(s).where(eq(s.tenantId, admin.tenantId));
    expect(left).toEqual([{ title: "Trang điểm" }]);
  });
});

describe("budget", () => {
  it("rejects negative amounts and deleting a category that still has items", async () => {
    const { admin, wedding } = await weddingCtx(db);
    const [cat] = await admin.db
      .insert(schema.budgetCategories)
      .values({ tenantId: admin.tenantId, weddingId: wedding.id, name: "Tiệc" })
      .returning();
    const item = { tenantId: admin.tenantId, categoryId: cat!.id, title: "Nhà hàng" };
    expect(await constraintOf(admin.db.insert(schema.budgetItems).values({ ...item, paidAmount: -1 }))).toBe(
      "budget_items_amounts_check",
    );
    await admin.db.insert(schema.budgetItems).values({ ...item, estimateAmount: 150_000_000 });
    expect(
      await constraintOf(admin.db.delete(schema.budgetCategories).where(eq(schema.budgetCategories.id, cat!.id))),
    ).toBe("budget_items_category_fk");
  });
});

describe("gift ledger", () => {
  it("ties import entries to a batch, protects batches and guests that have gifts", async () => {
    const { admin, wedding } = await weddingCtx(db);
    const guest = await createGuest(admin, { displayName: "Nam", eventIds: [] });
    const e = schema.giftEntries;
    const entry = {
      tenantId: admin.tenantId,
      weddingId: wedding.id,
      amount: 500_000,
      currency: "VND",
      method: "transfer",
    };
    expect(await constraintOf(admin.db.insert(e).values({ ...entry, source: "import" }))).toBe(
      "gift_entries_batch_check",
    );
    expect(await constraintOf(admin.db.insert(e).values({ ...entry, source: "manual", amount: 0 }))).toBe(
      "gift_entries_amount_check",
    );
    expect(
      await constraintOf(admin.db.insert(e).values({ ...entry, source: "manual", matchedBy: "manual" })),
    ).toBe("gift_entries_matched_guest_check");

    const [batch] = await admin.db
      .insert(schema.giftImportBatches)
      .values({ tenantId: admin.tenantId, weddingId: wedding.id, fileName: "sao-ke.csv", rowCount: 2 })
      .returning();
    await admin.db.insert(e).values([
      { ...entry, source: "import", importBatchId: batch!.id, externalRef: "stmt:1", status: "needs_review" },
      {
        ...entry,
        source: "import",
        importBatchId: batch!.id,
        externalRef: "stmt:2",
        guestId: guest.id,
        matchedBy: "code",
      },
    ]);
    expect(
      await constraintOf(
        admin.db.insert(e).values({ ...entry, source: "import", importBatchId: batch!.id, externalRef: "stmt:1" }),
      ),
    ).toBe("gift_entries_tenant_external_ref");
    await admin.db.insert(e).values({ ...entry, source: "manual", method: "cash", guestId: guest.id });

    expect(await constraintOf(admin.db.delete(schema.guests).where(eq(schema.guests.id, guest.id)))).toBe(
      "gift_entries_guest_fk",
    );
    // A batch with entries cannot be deleted; undoing an import removes its entries first.
    const deleteBatch = () =>
      admin.db.delete(schema.giftImportBatches).where(eq(schema.giftImportBatches.id, batch!.id));
    expect(await constraintOf(deleteBatch())).toBe("gift_entries_import_batch_fk");
    await admin.db.delete(e).where(and(eq(e.tenantId, admin.tenantId), eq(e.importBatchId, batch!.id)));
    await deleteBatch();
    const left = await admin.db.select({ source: e.source }).from(e).where(eq(e.tenantId, admin.tenantId));
    expect(left).toEqual([{ source: "manual" }]);
  });
});
