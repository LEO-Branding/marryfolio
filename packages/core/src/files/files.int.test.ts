import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { and, eq, schema, sql } from "@app/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors.js";
import { CORE_ACTIONS, type FilePurposeDef } from "../module.js";
import type { TenantContext } from "../tenancy/context.js";
import { createPolicy, type Policy } from "../tenancy/policy.js";
import { addMember, closeTestDb, ctxAs, makeTenantCtx, testDb } from "../test/db.js";
import {
  getFileForDownload,
  openStoredFile,
  softDeleteFile,
  storeUpload,
  type FileDeps,
} from "./files.js";
import { LocalDiskStorage } from "./local-disk.js";
import { MIME_SETS } from "./mime.js";
import { htmlBytes, lateDocxBytes, pdfBytes } from "./test-fixtures.js";
import type { FileStorage } from "./storage.js";

const db = testDb();
let root: string;
let storage: LocalDiskStorage;
let deps: FileDeps;

type Act = (typeof CORE_ACTIONS)[number] | "doc.read" | "doc.write" | "doc.readOwn";
const cells = (v: boolean) =>
  Object.fromEntries(CORE_ACTIONS.map((a) => [a, v])) as Record<(typeof CORE_ACTIONS)[number], boolean>;
// `member` writes only its own docs: the only role with an "own" cell, which the delete tests need.
const POLICY = createPolicy<"admin" | "member", Act>({
  roles: ["admin", "member"],
  matrix: {
    admin: { ...cells(true), "doc.read": true, "doc.write": true, "doc.readOwn": true },
    member: { ...cells(false), "doc.read": true, "doc.write": "own", "doc.readOwn": "own" },
  },
}) as Policy<string, string>;

const purposes: FilePurposeDef<string>[] = [
  { id: "test.doc", maxBytes: 5000, mimes: MIME_SETS.documents, writeAction: "doc.write", readAction: "doc.read" },
  { id: "test.audio", maxBytes: 5000, mimes: MIME_SETS.audio, writeAction: "doc.write", readAction: "doc.read" },
  // Members upload it but only admins (settings.manage) may read it back.
  { id: "test.adminRead", maxBytes: 5000, mimes: MIME_SETS.documents, writeAction: "doc.write", readAction: "settings.manage" },
  // Read cell "own": proves getFileForDownload derives ownsRecord from the row owner.
  { id: "test.ownRead", maxBytes: 5000, mimes: MIME_SETS.documents, writeAction: "doc.write", readAction: "doc.readOwn" },
  {
    id: "test.hidden",
    maxBytes: 5000,
    mimes: MIME_SETS.documents,
    writeAction: "doc.write",
    readAction: "doc.read",
    canRead: async () => false,
  },
];

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "files-int-"));
  storage = new LocalDiskStorage(root);
  deps = { storage, purposeById: (id) => purposes.find((p) => p.id === id) };
});
afterAll(async () => {
  await closeTestDb();
  await rm(root, { recursive: true, force: true });
});

const bodyOf = (data: Uint8Array, chunk = 700) =>
  new ReadableStream<Uint8Array>({
    start(c) {
      for (let i = 0; i < data.length; i += chunk) c.enqueue(data.subarray(i, i + chunk));
      c.close();
    },
  });

async function blobCount(): Promise<number> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  return entries.filter((e) => e.isFile()).length;
}
const rowCount = async (ctx: TenantContext) =>
  (await db.select().from(schema.files).where(eq(schema.files.tenantId, ctx.tenantId))).length;

const upload = (ctx: TenantContext, purpose: string, data: Uint8Array, name = "a.pdf", declared = "application/pdf") =>
  storeUpload(ctx, deps, purpose, { body: bodyOf(data), originalName: name, declaredMime: declared });

const readAll = async (s: ReadableStream<Uint8Array>) => new Uint8Array(await new Response(s).arrayBuffer());

async function rejects<T extends Error>(p: Promise<unknown>, cls: new (...a: never[]) => T): Promise<T> {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(cls);
  return err as T;
}

describe("storeUpload", () => {
  it("stores the blob and a row with the canonical mime, size and sha256", async () => {
    const ctx = await makeTenantCtx(db, POLICY);
    const data = pdfBytes();
    const { fileId } = await upload(ctx, "test.doc", data, "Bài tập.pdf");
    const [row] = await db.select().from(schema.files).where(eq(schema.files.id, fileId));
    expect(row).toMatchObject({
      tenantId: ctx.tenantId,
      ownerUserId: ctx.userId,
      purpose: "test.doc",
      originalName: "Bài tập.pdf",
      mime: "application/pdf",
      sizeBytes: data.length,
    });
    expect(row!.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(row!.storageKey).toBe(`${ctx.tenantId}/${fileId.slice(0, 2)}/${fileId}`);
    const dl = await getFileForDownload(ctx, deps, fileId);
    expect(await readAll(await dl.open())).toEqual(data);
  });

  it("upload over maxBytes aborts and leaves no blob or row", async () => {
    const ctx = await makeTenantCtx(db, POLICY);
    const before = await blobCount();
    const big = new Uint8Array(6000);
    big.set(pdfBytes());
    const err = await rejects(upload(ctx, "test.doc", big), ValidationError);
    expect(err.issues).toEqual([{ path: "file", message: "too_large" }]);
    expect(await blobCount()).toBe(before);
    expect(await rowCount(ctx)).toBe(0);
  });

  it("type_rejected leaves no blob or row", async () => {
    const ctx = await makeTenantCtx(db, POLICY);
    const before = await blobCount();
    const err = await rejects(upload(ctx, "test.audio", htmlBytes(), "a.mp3", "audio/mpeg"), ValidationError);
    expect(err.issues).toEqual([{ path: "file", message: "type_rejected" }]);
    expect(await blobCount()).toBe(before);
    expect(await rowCount(ctx)).toBe(0);
  });

  it("insert failure removes the blob", async () => {
    const ctx = await makeTenantCtx(db, POLICY);
    const before = await blobCount();
    // No such user: the owner foreign key makes the insert fail after the blob is written.
    const ghost = ctxAs(ctx, randomUUID(), "admin");
    await expect(upload(ghost, "test.doc", pdfBytes())).rejects.toThrow();
    expect(await blobCount()).toBe(before);
    expect(await rowCount(ctx)).toBe(0);
  });

  it("asserts the purpose's writeAction before reading a byte", async () => {
    const admin = await makeTenantCtx(db, POLICY);
    const noWrite = { ...ctxAs(admin, admin.userId, "member"), policy: createPolicy({
      roles: ["admin", "member"],
      matrix: {
        admin: { ...cells(true), "doc.read": true, "doc.write": true },
        member: { ...cells(false), "doc.read": true, "doc.write": false },
      },
    }) as Policy<string, string> };
    const before = await blobCount();
    await rejects(upload(noWrite, "test.doc", pdfBytes()), ForbiddenError);
    expect(await blobCount()).toBe(before);
  });

  it("writeActionOverride replaces the purpose's writeAction", async () => {
    const admin = await makeTenantCtx(db, POLICY);
    const member = await addMember(admin, "member");
    const input = () => ({ body: bodyOf(pdfBytes()), originalName: "a.pdf", declaredMime: "application/pdf" });
    await rejects(storeUpload(member, deps, "test.adminRead", input(), { writeActionOverride: "settings.manage" }), ForbiddenError);
    const ok = await storeUpload(member, deps, "test.adminRead", input(), { writeActionOverride: "doc.read" });
    expect(ok.fileId).toBeTruthy();
  });

  it("a purpose with a feature refuses a tenant without it and stores nothing, role first", async () => {
    const admin = await makeTenantCtx(db, POLICY);
    const paid: FilePurposeDef<string> = { ...purposes[0]!, id: "test.paid", feature: "test.paid" };
    const d: FileDeps = { storage, purposeById: () => paid };
    const asked: string[] = [];
    const lacking = {
      ...admin,
      entitlements: {
        has: async (_scope: unknown, feature: string) => {
          asked.push(feature);
          return false;
        },
      },
    };
    const input = () => ({ body: bodyOf(pdfBytes()), originalName: "a.pdf", declaredMime: "application/pdf" });
    const before = await blobCount();
    const err = await rejects(storeUpload(lacking, d, paid.id, input()), ForbiddenError);
    expect(err.code).toBe("feature_not_in_plan");
    expect(asked).toEqual(["test.paid"]);
    expect(await blobCount()).toBe(before);
    expect(await rowCount(admin)).toBe(0);

    // "member" has no settings.manage: the role refusal comes first.
    const member = { ...(await addMember(admin, "member")), entitlements: lacking.entitlements };
    const role = await rejects(
      storeUpload(member, d, paid.id, input(), { writeActionOverride: "settings.manage" }),
      ForbiddenError,
    );
    expect(role.code).toBe("forbidden");

    expect((await storeUpload(admin, d, paid.id, input())).fileId).toBeTruthy();
  });

  it("unknown purpose is a validation error", async () => {
    const ctx = await makeTenantCtx(db, POLICY);
    const err = await rejects(upload(ctx, "nope.nope", pdfBytes()), ValidationError);
    expect(err.issues).toEqual([{ path: "purpose", message: "unknown_purpose" }]);
  });

  it("sanitises the original name", async () => {
    const ctx = await makeTenantCtx(db, POLICY);
    const dirty = `..${"/"}x\\y\u0000\u0007${"n".repeat(300)}.pdf`;
    const { fileId } = await upload(ctx, "test.doc", pdfBytes(), dirty);
    const [row] = await db.select().from(schema.files).where(eq(schema.files.id, fileId));
    expect([...row!.originalName].every((ch) => ch.charCodeAt(0) >= 0x20 && ch !== "/" && ch !== "\\")).toBe(true);
    expect(row!.originalName.length).toBeLessThanOrEqual(200);
    const { fileId: other } = await upload(ctx, "test.doc", pdfBytes(), "\u0001/");
    const [r2] = await db.select().from(schema.files).where(eq(schema.files.id, other));
    expect(r2!.originalName.length).toBeGreaterThan(0);
  });

  it("detects a docx whose content types come late, with and without a local path", async () => {
    const ctx = await makeTenantCtx(db, POLICY);
    const docPurpose: FilePurposeDef<string> = { ...purposes[0]!, id: "test.bigdoc", maxBytes: 100_000 };
    const streamOnly: FileStorage = {
      put: (k, d) => storage.put(k, d),
      get: (k, r) => storage.get(k, r),
      remove: (k) => storage.remove(k),
    };
    for (const s of [storage, streamOnly]) {
      const d: FileDeps = { storage: s, purposeById: (id) => (id === docPurpose.id ? docPurpose : undefined) };
      const { fileId } = await storeUpload(ctx, d, docPurpose.id, {
        body: bodyOf(lateDocxBytes()),
        originalName: "a.docx",
        declaredMime: "",
      });
      const [row] = await db.select().from(schema.files).where(eq(schema.files.id, fileId));
      expect(row!.mime).toBe("application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    }
  });
});

describe("openStoredFile", () => {
  it("rejects another owner and another purpose", async () => {
    const admin = await makeTenantCtx(db, POLICY);
    const member = await addMember(admin, "member");
    const { fileId } = await upload(member, "test.doc", pdfBytes());
    const ok = await openStoredFile(admin, deps, fileId, { purpose: "test.doc", ownerUserId: member.userId });
    expect(ok.meta.id).toBe(fileId);
    expect(await readAll(await ok.open({ start: 0, end: 3 }))).toEqual(pdfBytes().subarray(0, 4));
    await rejects(openStoredFile(admin, deps, fileId, { purpose: "test.doc", ownerUserId: admin.userId }), NotFoundError);
    await rejects(openStoredFile(admin, deps, fileId, { purpose: "test.audio", ownerUserId: member.userId }), NotFoundError);
  });

  it("does not open a deleted file", async () => {
    const ctx = await makeTenantCtx(db, POLICY);
    const { fileId } = await upload(ctx, "test.doc", pdfBytes());
    await softDeleteFile(ctx, deps, fileId);
    await rejects(openStoredFile(ctx, deps, fileId, { purpose: "test.doc", ownerUserId: ctx.userId }), NotFoundError);
  });
});

describe("getFileForDownload", () => {
  it("other tenant gets NotFoundError", async () => {
    const a = await makeTenantCtx(db, POLICY);
    const b = await makeTenantCtx(db, POLICY);
    const { fileId } = await upload(a, "test.doc", pdfBytes());
    await rejects(getFileForDownload(b, deps, fileId), NotFoundError);
    await rejects(softDeleteFile(b, deps, fileId), NotFoundError);
    await rejects(openStoredFile(b, deps, fileId, { purpose: "test.doc", ownerUserId: a.userId }), NotFoundError);
  });

  it("readAction enforced", async () => {
    const admin = await makeTenantCtx(db, POLICY);
    const member = await addMember(admin, "member");
    const { fileId } = await upload(member, "test.adminRead", pdfBytes());
    await rejects(getFileForDownload(member, deps, fileId), NotFoundError);
    expect((await getFileForDownload(admin, deps, fileId)).meta.id).toBe(fileId);
  });

  it("an own-read purpose: a member reads their own file, not another member's; admin reads both", async () => {
    const admin = await makeTenantCtx(db, POLICY);
    const alice = await addMember(admin, "member");
    const bob = await addMember(admin, "member");
    const { fileId } = await upload(alice, "test.ownRead", pdfBytes());
    expect((await getFileForDownload(alice, deps, fileId)).meta.id).toBe(fileId);
    await rejects(getFileForDownload(bob, deps, fileId), NotFoundError);
    expect((await getFileForDownload(admin, deps, fileId)).meta.id).toBe(fileId);
  });

  it("canRead=false hides the file", async () => {
    const ctx = await makeTenantCtx(db, POLICY);
    const { fileId } = await upload(ctx, "test.hidden", pdfBytes());
    await rejects(getFileForDownload(ctx, deps, fileId), NotFoundError);
  });

  it("a purpose the app no longer defines hides the file", async () => {
    const ctx = await makeTenantCtx(db, POLICY);
    const { fileId } = await upload(ctx, "test.doc", pdfBytes());
    await rejects(
      getFileForDownload(ctx, { ...deps, purposeById: () => undefined }, fileId),
      NotFoundError,
    );
  });

  it("an unknown id is NotFoundError", async () => {
    const ctx = await makeTenantCtx(db, POLICY);
    await rejects(getFileForDownload(ctx, deps, randomUUID()), NotFoundError);
  });
});

describe("softDeleteFile", () => {
  it("member cannot soft-delete another member's file", async () => {
    const admin = await makeTenantCtx(db, POLICY);
    const m1 = await addMember(admin, "member");
    const m2 = await addMember(admin, "member");
    const { fileId } = await upload(m1, "test.doc", pdfBytes());
    await rejects(softDeleteFile(m2, deps, fileId), ForbiddenError);
    const [row] = await db.select().from(schema.files).where(eq(schema.files.id, fileId));
    expect(row!.deletedAt).toBeNull();
    await softDeleteFile(m1, deps, fileId);
  });

  it("soft delete writes audit and hides the file", async () => {
    const ctx = await makeTenantCtx(db, POLICY);
    const { fileId } = await upload(ctx, "test.doc", pdfBytes());
    await softDeleteFile(ctx, deps, fileId);
    await rejects(getFileForDownload(ctx, deps, fileId), NotFoundError);
    const [row] = await db.select().from(schema.files).where(eq(schema.files.id, fileId));
    expect(row!.deletedAt).not.toBeNull();
    const audits = await db
      .select()
      .from(schema.auditEvents)
      .where(and(eq(schema.auditEvents.tenantId, ctx.tenantId), eq(schema.auditEvents.action, "file.delete")));
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ actorUserId: ctx.userId, targetType: "file", targetId: fileId });
    // Deleting twice finds nothing: no second audit row.
    await rejects(softDeleteFile(ctx, deps, fileId), NotFoundError);
  });
});

describe("tenant upload quota", () => {
  const pdfLen = pdfBytes().length;
  const withQuota = (bytes: number): FileDeps => ({ ...deps, quotaBytes: () => bytes });
  const up = (ctx: TenantContext, d: FileDeps) =>
    storeUpload(ctx, d, "test.doc", { body: bodyOf(pdfBytes()), originalName: "a.pdf", declaredMime: "application/pdf" });

  it("rejects an upload that would pass the quota and leaves no blob or row", async () => {
    const ctx = await makeTenantCtx(db, POLICY);
    const d = withQuota(pdfLen + 10);
    await up(ctx, d);
    const before = await blobCount();
    const err = await rejects(up(ctx, d), ValidationError);
    expect(err.issues).toEqual([{ path: "file", message: "quota_exceeded" }]);
    expect(await blobCount()).toBe(before);
    expect(await rowCount(ctx)).toBe(1);
  });

  it("counts soft-deleted files, whose blobs stay", async () => {
    const ctx = await makeTenantCtx(db, POLICY);
    const d = withQuota(pdfLen + 10);
    const { fileId } = await up(ctx, d);
    await softDeleteFile(ctx, d, fileId);
    await rejects(up(ctx, d), ValidationError);
  });

  it("aborts while streaming once the remaining quota is passed", async () => {
    const ctx = await makeTenantCtx(db, POLICY);
    const before = await blobCount();
    const err = await rejects(up(ctx, withQuota(pdfLen - 1)), ValidationError);
    expect(err.issues).toEqual([{ path: "file", message: "quota_exceeded" }]);
    expect(await blobCount()).toBe(before);
  });

  it("does not count another tenant's files", async () => {
    const a = await makeTenantCtx(db, POLICY);
    const b = await makeTenantCtx(db, POLICY);
    const d = withQuota(pdfLen + 10);
    await up(a, d);
    await up(b, d);
  });

  it("concurrent uploads near the limit admit at most what fits", async () => {
    const ctx = await makeTenantCtx(db, POLICY);
    const d = withQuota(pdfLen * 2 + 10);
    const before = await blobCount();
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => up(ctx, d)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(2);
    for (const r of results) {
      if (r.status === "rejected") expect((r.reason as ValidationError).issues[0]!.message).toBe("quota_exceeded");
    }
    expect(await rowCount(ctx)).toBe(2);
    expect(await blobCount()).toBe(before + 2);
  });

  it("takes the per-tenant lock before the final check, so uploads of one tenant serialise", async () => {
    const ctx = await makeTenantCtx(db, POLICY);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const held = new Promise<void>((r) => (locked = r));
    const holder = db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${ctx.tenantId}))`);
      locked();
      await gate;
    });
    await held;
    let done = false;
    const upload1 = up(ctx, withQuota(pdfLen + 10)).finally(() => (done = true));
    await new Promise((r) => setTimeout(r, 300));
    expect(done).toBe(false);
    release();
    await holder;
    await upload1;
    expect(await rowCount(ctx)).toBe(1);
  });

  it("logs a failed cleanup with the key and keeps the original error", async () => {
    const ctx = await makeTenantCtx(db, POLICY);
    const calls: { obj: Record<string, unknown>; msg: string }[] = [];
    const failing: FileStorage = {
      put: (k, data) => storage.put(k, data),
      get: (k, r) => storage.get(k, r),
      remove: async () => {
        throw new Error("disk gone");
      },
    };
    const d: FileDeps = {
      ...deps,
      storage: failing,
      quotaBytes: () => 1,
      log: { error: (obj, msg) => calls.push({ obj: obj as Record<string, unknown>, msg }) },
    };
    await rejects(up(ctx, d), ValidationError);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.obj.key).toEqual(expect.stringContaining(ctx.tenantId));
    expect(JSON.stringify(calls[0]!.obj.err)).toContain("disk gone");
  });
});
