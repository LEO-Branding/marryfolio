import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { ForbiddenError, InvalidStateError, NotFoundError, ValidationError, type TenantContext } from "@app/core";
import { LocalDiskStorage, storeUpload, type FileDeps } from "@app/core/files";
import { addMember, closeTestDb, testDb } from "@app/core/test";
import { and, eq, schema } from "@app/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createGuest, type GuestWithEvents } from "../guests.js";
import { weddingCtx } from "../test-support.js";
import { createGiftEntry, listGiftEntries } from "./entries.js";
import { giftsModule } from "./module.js";
import {
  commitStatement,
  deleteImportBatch,
  listImportBatches,
  previewStatement,
  statementExternalRef,
} from "./statement-import.js";

const db = testDb();
let root: string;
let deps: FileDeps;

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "stmt-int-"));
  const purposes = giftsModule.filePurposes ?? [];
  deps = { storage: new LocalDiskStorage(root), purposeById: (id) => purposes.find((p) => p.id === id) };
});
afterAll(async () => {
  await closeTestDb();
  await rm(root, { recursive: true, force: true });
});

const HEADER = "Ngày giao dịch,Số tiền ghi có,Số tiền ghi nợ,Nội dung,Số tham chiếu,Tên người chuyển";
// Real exports open with a narrow title row: the importer must still see every column after it.
const csvOf = (...lines: string[]) => ["SAO KE TAI KHOAN", HEADER, ...lines].join("\n") + "\n";

const upload = async (ctx: TenantContext, text: string, mime = "text/csv") => {
  const data = new TextEncoder().encode(text);
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(data);
      c.close();
    },
  });
  const { fileId } = await storeUpload(ctx, deps, "gifts.statement", {
    body,
    originalName: "sao-ke.csv",
    declaredMime: mime,
  });
  return fileId;
};

async function setup() {
  const { admin } = await weddingCtx(db);
  const a = await createGuest(admin, { displayName: "Anh A", side: "groom", eventIds: [] });
  const b = await createGuest(admin, { displayName: "Chi B", side: "both", eventIds: [] });
  return { admin, a, b };
}

const statementOf = (a: GuestWithEvents, b: GuestWithEvents) =>
  csvOf(
    `01/02/2027,500000,,MUNGCUOI ${a.inviteCode},,NGUYEN VAN A`,
    `02/02/2027,300000,,Mừng cưới ${b.inviteCode!.toLowerCase()},,TRAN THI B`,
    "03/02/2027,200000,,chuc mung hanh phuc,,LE C",
    "04/02/2027,,100000,Rut tien,,",
  );

const total = async (ctx: TenantContext) => (await listGiftEntries(ctx)).reduce((s, e) => s + e.amount, 0);

describe("statement import", () => {
  it("preview counts matched, review and skipped rows and names the matched guest", async () => {
    const { admin, a, b } = await setup();
    const id = await upload(admin, statementOf(a, b));
    const p = await previewStatement(admin, deps, id);
    expect(p).toMatchObject({ fileName: "sao-ke.csv", total: 3, matched: 2, review: 1, duplicates: 0, skipped: 1, errors: [] });
    expect(p.rows[0]).toMatchObject({ amount: 500000, guestId: a.id, guestName: "Anh A", duplicate: false });
    expect(p.rows[0]!.match).toEqual({ kind: "code", code: a.inviteCode });
    expect(p.rows[1]).toMatchObject({ guestName: "Chi B" });
    expect(p.rows[2]).toMatchObject({ guestId: null, guestName: null });
    // Nothing is written by a preview.
    expect(await listGiftEntries(admin)).toHaveLength(0);
  });

  it("commit auto-confirms code matches and queues the rest for review", async () => {
    const { admin, a, b } = await setup();
    const id = await upload(admin, statementOf(a, b));
    const r = await commitStatement(admin, deps, id, "bride");
    expect(r).toMatchObject({ created: 3, matched: 2, review: 1, duplicates: 0 });
    const entries = await listGiftEntries(admin, { batchId: r.batchId });
    expect(entries).toHaveLength(3);
    const ea = entries.find((e) => e.guestId === a.id)!;
    expect(ea).toMatchObject({
      status: "confirmed",
      matchedBy: "code",
      side: "groom",
      source: "import",
      method: "transfer",
      currency: "VND",
      receivedOn: "2027-02-01",
      amount: 500000,
      payerName: "NGUYEN VAN A",
    });
    // A guest on both sides takes the side chosen for the import.
    expect(entries.find((e) => e.guestId === b.id)).toMatchObject({ status: "confirmed", side: "bride" });
    const review = entries.filter((e) => e.status === "needs_review");
    expect(review).toHaveLength(1);
    expect(review[0]).toMatchObject({ guestId: null, matchedBy: null, side: "bride", bankNote: "chuc mung hanh phuc" });
    const [batch] = await listImportBatches(admin);
    expect(batch).toMatchObject({ id: r.batchId, rowCount: 3, entries: 3, review: 1, confirmed: 2, fileName: "sao-ke.csv" });
  });

  it("re-uploading the same bytes imports nothing and the total does not change", async () => {
    const { admin, a, b } = await setup();
    const text = statementOf(a, b);
    await commitStatement(admin, deps, await upload(admin, text), "both");
    const before = await total(admin);
    const second = await upload(admin, text);
    const p = await previewStatement(admin, deps, second);
    expect(p).toMatchObject({ matched: 0, review: 0, duplicates: 3 });
    expect(p.rows.every((r) => r.duplicate)).toBe(true);
    expect(await commitStatement(admin, deps, second, "both")).toMatchObject({ created: 0, duplicates: 3 });
    expect(await total(admin)).toBe(before);
  });

  it("an overlapping statement only adds the new rows", async () => {
    const { admin, a, b } = await setup();
    await commitStatement(admin, deps, await upload(admin, statementOf(a, b)), "both");
    const more = csvOf(
      `01/02/2027,500000,,MUNGCUOI ${a.inviteCode},,NGUYEN VAN A`,
      "09/02/2027,150000,,them mot khoan,,",
    );
    expect(await commitStatement(admin, deps, await upload(admin, more), "both")).toMatchObject({
      created: 1,
      duplicates: 1,
    });
  });

  it("committing the same file twice is refused", async () => {
    const { admin, a, b } = await setup();
    const id = await upload(admin, statementOf(a, b));
    await commitStatement(admin, deps, id, "both");
    await expect(commitStatement(admin, deps, id, "both")).rejects.toBeInstanceOf(InvalidStateError);
  });

  it("two identical rows in one file stay two entries and re-import as two duplicates", async () => {
    const { admin } = await setup();
    const text = csvOf("05/02/2027,100000,,cung noi dung,,", "05/02/2027,100000,,cung noi dung,,");
    expect(await commitStatement(admin, deps, await upload(admin, text), "both")).toMatchObject({
      created: 2,
      duplicates: 0,
    });
    expect(await commitStatement(admin, deps, await upload(admin, text), "both")).toMatchObject({
      created: 0,
      duplicates: 2,
    });
  });

  it("a bank reference makes the key independent of the row's position", () => {
    const row = { line: 3, date: "2027-02-01", amount: 5, note: "Mừng cưới", payerName: null, bankRef: "FT1" };
    expect(statementExternalRef(row, 0)).toBe(statementExternalRef({ ...row, line: 9 }, 4));
    expect(statementExternalRef(row, 0)).toMatch(/^stmt:[0-9a-f]{64}$/);
    const noRef = { ...row, bankRef: null };
    expect(statementExternalRef(noRef, 0)).not.toBe(statementExternalRef(noRef, 1));
    expect(statementExternalRef(noRef, 0)).toBe(statementExternalRef({ ...noRef, note: "MUNG CUOI" }, 0));
  });

  it("only the uploader may preview or commit, and a viewer is forbidden", async () => {
    const { admin, a, b } = await setup();
    const id = await upload(admin, statementOf(a, b));
    const other = await addMember(admin, "member");
    await expect(previewStatement(other, deps, id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(commitStatement(other, deps, id, "both")).rejects.toBeInstanceOf(NotFoundError);
    const viewer = await addMember(admin, "viewer");
    await expect(previewStatement(viewer, deps, id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(commitStatement(viewer, deps, id, "both")).rejects.toBeInstanceOf(ForbiddenError);
    await expect(listImportBatches(viewer)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(previewStatement(admin, deps, "not-a-uuid")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("a file of another purpose is not a statement", async () => {
    const { admin } = await setup();
    const id = await upload(admin, csvOf("05/02/2027,1,,x,,"));
    await db.update(schema.files).set({ purpose: "wedding.image" }).where(eq(schema.files.id, id));
    await expect(previewStatement(admin, deps, id)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("an invalid side is rejected", async () => {
    const { admin } = await setup();
    const id = await upload(admin, csvOf("05/02/2027,1,,x,,"));
    await expect(commitStatement(admin, deps, id, "nobody" as never)).rejects.toBeInstanceOf(ValidationError);
  });

  it("a file without a header row is a ValidationError", async () => {
    const { admin } = await setup();
    const id = await upload(admin, "a,b\n1,2\n");
    await expect(previewStatement(admin, deps, id)).rejects.toBeInstanceOf(ValidationError);
  });

  it("undo removes every entry of the batch, reviewed ones included, and keeps manual entries", async () => {
    const { admin, a, b } = await setup();
    const manual = await createGiftEntry(admin, { guestId: a.id, amount: 77, method: "cash" });
    const id = await upload(admin, statementOf(a, b));
    const { batchId } = await commitStatement(admin, deps, id, "both");
    const [queued] = await listGiftEntries(admin, { batchId, status: "needs_review" });
    // Confirm the review row the way the review queue will.
    await db
      .update(schema.giftEntries)
      .set({ status: "confirmed", guestId: a.id, matchedBy: "manual" })
      .where(eq(schema.giftEntries.id, queued!.id));
    const [batch] = await listImportBatches(admin);
    expect(batch).toMatchObject({ entries: 3, review: 0, confirmed: 3 });

    await deleteImportBatch(admin, batchId);

    expect(await listImportBatches(admin)).toEqual([]);
    const left = await listGiftEntries(admin);
    expect(left.map((e) => e.id)).toEqual([manual.id]);
    const [file] = await db.select().from(schema.files).where(eq(schema.files.id, id));
    expect(file!.deletedAt).not.toBeNull();
    const [ev] = await db
      .select()
      .from(schema.auditEvents)
      .where(and(eq(schema.auditEvents.tenantId, admin.tenantId), eq(schema.auditEvents.action, "gift.importUndo")));
    expect(ev!.summary).toEqual({ batchId, entries: 3, confirmed: 3 });
    await expect(previewStatement(admin, deps, id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(deleteImportBatch(admin, batchId)).rejects.toBeInstanceOf(NotFoundError);

    // The same statement can be imported again afterwards.
    expect(await commitStatement(admin, deps, await upload(admin, statementOf(a, b)), "both")).toMatchObject({
      created: 3,
      duplicates: 0,
    });
  });

  it("undo is for writers and stays inside the tenant", async () => {
    const { admin, a, b } = await setup();
    const { batchId } = await commitStatement(admin, deps, await upload(admin, statementOf(a, b)), "both");
    const viewer = await addMember(admin, "viewer");
    await expect(deleteImportBatch(viewer, batchId)).rejects.toBeInstanceOf(ForbiddenError);
    const { admin: foreign } = await weddingCtx(db);
    await expect(deleteImportBatch(foreign, batchId)).rejects.toBeInstanceOf(NotFoundError);
    await expect(deleteImportBatch(admin, "nope")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("stores the note without control characters", async () => {
    const { admin, a } = await setup();
    // The upload gate already refuses a raw NUL byte in a CSV; other C0/DEL characters reach the importer.
    const dirty = `${String.fromCharCode(1)}${String.fromCharCode(127)}`;
    const note = `=HYPERLINK(""http://x"") ${dirty}MUNGCUOI ${a.inviteCode}`;
    const text = csvOf(`06/02/2027,100000,,"${note}",,`);
    await expect(upload(admin, text.replace("HYPERLINK", `HYPER${String.fromCharCode(0)}LINK`))).rejects.toBeInstanceOf(
      ValidationError,
    );
    const { batchId } = await commitStatement(admin, deps, await upload(admin, text), "both");
    const [e] = await listGiftEntries(admin, { batchId });
    expect(e!.bankNote).toBe(`=HYPERLINK("http://x") MUNGCUOI ${a.inviteCode}`);
  });
});
