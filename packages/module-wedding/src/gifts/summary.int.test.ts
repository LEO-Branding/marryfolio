import { randomUUID } from "node:crypto";
import { ForbiddenError, NotFoundError } from "@app/core";
import { resolveColumns, toCsv } from "@app/core/export";
import { addMember, closeTestDb, testDb } from "@app/core/test";
import { eq, schema } from "@app/db";
import { afterAll, describe, expect, it } from "vitest";
import { createGuest } from "../guests.js";
import { upsertEvent } from "../events.js";
import { submitRsvp } from "../rsvp.js";
import { publishedWithGuest, weddingCtx } from "../test-support.js";
import { createGiftEntry } from "./entries.js";
import { giftExports } from "./export.js";
import { setAttendance } from "./attendance.js";
import { giftSummary } from "./summary.js";

const db = testDb();
afterAll(closeTestDb);

const exportDef = (id: string) => giftExports.find((e) => e.id === id)!;

describe("attendance and summary", () => {
  it("setAttendance needs an invitation, sets and clears the time, and is audited", async () => {
    const { admin } = await weddingCtx(db);
    const ev = await upsertEvent(admin, { kind: "vn_tiec_cuoi", startsAt: new Date("2027-05-01T10:00:00Z") });
    const other = await upsertEvent(admin, { kind: "vn_vu_quy", startsAt: new Date("2027-05-01T02:00:00Z") });
    const guest = await createGuest(admin, { displayName: "Anh A", side: "groom", eventIds: [ev.id] });
    await expect(setAttendance(admin, guest.id, other.id, true)).rejects.toBeInstanceOf(NotFoundError);
    await expect(setAttendance(admin, guest.id, "nope", true)).rejects.toBeInstanceOf(NotFoundError);
    await setAttendance(admin, guest.id, ev.id, true);
    const at = async () =>
      (await db.select().from(schema.guestEvents).where(eq(schema.guestEvents.guestId, guest.id)))[0]!.attendedAt;
    const first = await at();
    expect(first).toBeInstanceOf(Date);
    await setAttendance(admin, guest.id, ev.id, true);
    expect(await at()).toEqual(first);
    await setAttendance(admin, guest.id, ev.id, false);
    expect(await at()).toBeNull();
    const audits = await db.select().from(schema.auditEvents).where(eq(schema.auditEvents.targetId, guest.id));
    expect(audits.filter((a) => a.action === "guest.attendance")).toHaveLength(3);
  });

  it("giftSummary reflects RSVP, attendance and confirmed money; viewers are refused", async () => {
    const { admin, event: ev, guest: a } = await publishedWithGuest(db);
    await createGuest(admin, { displayName: "Chị B", side: "bride", eventIds: [ev.id] });
    const [w] = await db.select().from(schema.weddings).where(eq(schema.weddings.tenantId, admin.tenantId));
    await submitRsvp(
      db,
      a.token,
      { answers: [{ eventId: ev.id, attending: true, adults: 1, children: 0 }] },
      { now: new Date(), mailDomain: null, baseUrl: "https://app.example.test" },
    );
    await setAttendance(admin, a.id, ev.id, true);
    await createGiftEntry(admin, { guestId: a.id, amount: 500000, method: "cash" });
    await createGiftEntry(admin, { amount: 70000, method: "cash", side: "bride" });
    await db.insert(schema.giftEntries).values({
      tenantId: admin.tenantId,
      weddingId: w!.id,
      amount: 999,
      currency: "VND",
      method: "transfer",
      source: "manual",
      status: "needs_review",
    });
    const s = await giftSummary(admin);
    expect(s.overall).toMatchObject({ invited: 2, rsvpYes: 1, attended: 1, gifted: 1, totals: { VND: 570000 } });
    expect(s.reviewCount).toBe(1);
    expect(s.unknownGiver).toEqual({ VND: 70000 });
    expect(s.bySide.map((r) => r.key)).toEqual(["groom", "bride", "both"]);
    // The published fixture guest has no side set, so it counts under "both".
    expect(s.bySide[2]).toMatchObject({ rsvpYes: 1, attended: 1, gifted: 1, totals: { VND: 500000 } });
    expect(s.bySide[1]!.totals).toEqual({});
    const viewer = await addMember(admin, "viewer");
    await expect(giftSummary(viewer)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("gifts.all neutralizes a formula in the untrusted bank note", async () => {
    const { admin } = await weddingCtx(db);
    const [w] = await db.select().from(schema.weddings).where(eq(schema.weddings.tenantId, admin.tenantId));
    const [batch] = await db
      .insert(schema.giftImportBatches)
      .values({ tenantId: admin.tenantId, weddingId: w!.id, fileName: "sk.csv", rowCount: 2 })
      .returning();
    const base = {
      tenantId: admin.tenantId,
      weddingId: w!.id,
      amount: 100000,
      currency: "VND",
      method: "transfer",
      source: "import",
      importBatchId: batch!.id,
    };
    await db.insert(schema.giftEntries).values([
      { ...base, status: "needs_review", bankNote: '=HYPERLINK("http://evil","x")', payerName: "+CMD", externalRef: randomUUID() },
      { ...base, status: "ignored", bankNote: "dropped", externalRef: randomUUID() },
    ]);
    const def = exportDef("gifts.all");
    const rows = await def.rows(admin);
    expect(rows).toHaveLength(1);
    const csv = toCsv(resolveColumns(def.columns, "vi"), rows, "Asia/Ho_Chi_Minh");
    expect(csv).toContain("'=HYPERLINK");
    expect(csv).not.toMatch(/(^|,)"?=HYPERLINK/m);
    expect(csv).toContain("'+CMD");
    expect(csv).not.toContain("dropped");
    expect(await def.rows(admin, { limit: 0 })).toHaveLength(0);
  });

  it("gifts.all dates are Date values so csv and xlsx print dd/MM/yyyy", async () => {
    const { admin } = await weddingCtx(db);
    await createGiftEntry(admin, { amount: 100, method: "cash", receivedOn: "2026-12-01" });
    await createGiftEntry(admin, { amount: 200, method: "cash", receivedOn: "2026-12-02" });
    const def = exportDef("gifts.all");
    const rows = await def.rows(admin);
    expect(rows[0]!.receivedOn).toBeInstanceOf(Date);
    expect(toCsv(resolveColumns(def.columns, "vi"), rows, "Asia/Ho_Chi_Minh")).toContain("01/12/2026");
  });

  it("gifts.ledger has one row per guest and currency, empty amount for no gift", async () => {
    const { admin } = await weddingCtx(db);
    const a = await createGuest(admin, { displayName: "Anh A", side: "groom", eventIds: [] });
    await createGuest(admin, { displayName: "Chị B", side: "bride", eventIds: [] });
    await createGiftEntry(admin, { guestId: a.id, amount: 100, method: "cash" });
    await createGiftEntry(admin, { guestId: a.id, amount: 200, method: "cash" });
    await createGiftEntry(admin, { guestId: a.id, amount: 5000, currency: "JPY", method: "cash" });
    const rows = await exportDef("gifts.ledger").rows(admin);
    expect(rows).toHaveLength(3);
    expect(rows.filter((r) => r.name === "Anh A").map((r) => [r.currency, r.amount, r.giftCount])).toEqual([
      ["JPY", 5000, 1],
      ["VND", 300, 2],
    ]);
    expect(rows.find((r) => r.name === "Chị B")).toMatchObject({ amount: null, giftCount: 0, rsvp: "Chưa trả lời" });
  });
});
