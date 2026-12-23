import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { NotFoundError, type TenantContext } from "@app/core";
import { LocalDiskStorage, getFileForDownload, storeUpload, type FileDeps } from "@app/core/files";
import { addMember, closeTestDb, testDb } from "@app/core/test";
import { eq, schema } from "@app/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { weddingCtx } from "../test-support.js";
import { createGiftEntry, deleteGiftEntry, listGiftEntries, updateGiftEntry } from "./entries.js";
import { giftsModule } from "./module.js";
import { resolveReviewItem } from "./review.js";
import { commitStatement, previewStatement } from "./statement-import.js";
import { giftSummary } from "./summary.js";

const db = testDb();
let root: string;
let deps: FileDeps;

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "gift-iso-"));
  const purposes = giftsModule.filePurposes ?? [];
  deps = { storage: new LocalDiskStorage(root), purposeById: (id) => purposes.find((p) => p.id === id) };
});
afterAll(async () => {
  await closeTestDb();
  await rm(root, { recursive: true, force: true });
});

async function upload(ctx: TenantContext, text: string) {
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
    declaredMime: "text/csv",
  });
  return fileId;
}

async function importedEntry(ctx: TenantContext) {
  const [w] = await db.select().from(schema.weddings).where(eq(schema.weddings.tenantId, ctx.tenantId));
  const [batch] = await db
    .insert(schema.giftImportBatches)
    .values({ tenantId: ctx.tenantId, weddingId: w!.id, fileName: "x.csv", rowCount: 1 })
    .returning();
  const [e] = await db
    .insert(schema.giftEntries)
    .values({
      tenantId: ctx.tenantId,
      weddingId: w!.id,
      amount: 100000,
      currency: "VND",
      method: "transfer",
      side: "both",
      source: "import",
      importBatchId: batch!.id,
      status: "needs_review",
      externalRef: randomUUID(),
    })
    .returning();
  return e!;
}

describe("cross-tenant isolation", () => {
  it("update, delete and review of another tenant's entry are NotFound and change nothing", async () => {
    const mine = await weddingCtx(db);
    const theirs = await weddingCtx(db);
    const manual = await createGiftEntry(theirs.admin, { amount: 5000, method: "cash" });
    const imported = await importedEntry(theirs.admin);
    await expect(
      updateGiftEntry(mine.admin, manual.id, { amount: 9, method: "cash" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(deleteGiftEntry(mine.admin, manual.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(resolveReviewItem(mine.admin, imported.id, { kind: "ignore" })).rejects.toBeInstanceOf(NotFoundError);
    await expect(resolveReviewItem(mine.admin, imported.id, { kind: "unknown" })).rejects.toBeInstanceOf(NotFoundError);
    const after = await listGiftEntries(theirs.admin);
    expect(after.find((e) => e.id === manual.id)!.amount).toBe(5000);
    expect(after.find((e) => e.id === imported.id)!.status).toBe("needs_review");
  });

  it("preview and commit of another tenant's statement file are NotFound", async () => {
    const mine = await weddingCtx(db);
    const theirs = await weddingCtx(db);
    const fileId = await upload(theirs.admin, "Ngày giao dịch,Số tiền,Nội dung\n01/02/2027,100000,x\n");
    await expect(previewStatement(mine.admin, deps, fileId)).rejects.toBeInstanceOf(NotFoundError);
    await expect(commitStatement(mine.admin, deps, fileId, "both")).rejects.toBeInstanceOf(NotFoundError);
    expect(await listGiftEntries(theirs.admin)).toEqual([]);
  });

  it("summary and list never include another tenant's rows", async () => {
    const mine = await weddingCtx(db);
    const theirs = await weddingCtx(db);
    await createGiftEntry(theirs.admin, { amount: 777000, method: "cash" });
    expect(await listGiftEntries(mine.admin)).toEqual([]);
    const s = await giftSummary(mine.admin);
    expect(s.overall.totals).toEqual({});
    expect(s.unknownGiver).toEqual({});
  });
});

describe("statement file privacy", () => {
  it("another member with the write permission cannot download the uploader's statement by id", async () => {
    const { admin } = await weddingCtx(db);
    const fileId = await upload(admin, "Ngày giao dịch,Số tiền,Nội dung\n01/02/2027,100000,x\n");
    const other = await addMember(admin, "member");
    await expect(getFileForDownload(other, deps, fileId)).rejects.toBeInstanceOf(NotFoundError);
    expect((await getFileForDownload(admin, deps, fileId)).meta.id).toBe(fileId);
  });
});
