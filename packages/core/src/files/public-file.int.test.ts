import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NotFoundError } from "../errors.js";
import type { FileMeta, FilePurposeDef } from "../module.js";
import type { TenantContext } from "../tenancy/context.js";
import { closeTestDb, makeTenantCtx, testDb } from "../test/db.js";
import { softDeleteFile, storeUpload, type FileDeps } from "./files.js";
import { LocalDiskStorage } from "./local-disk.js";
import { MIME_SETS } from "./mime.js";
import { getPublicFile } from "./public-file.js";
import { pngBytes } from "./test-fixtures.js";

const db = testDb();
let root: string;
let deps: FileDeps;

const purposes: FilePurposeDef<string>[] = [
  { id: "test.image", maxBytes: 5000, mimes: MIME_SETS.images, writeAction: "settings.manage", readAction: "settings.manage" },
];

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "public-file-int-"));
  deps = { storage: new LocalDiskStorage(root), purposeById: (id) => purposes.find((p) => p.id === id) };
});
afterAll(async () => {
  await closeTestDb();
  await rm(root, { recursive: true, force: true });
});

const body = (data: Uint8Array) =>
  new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(data);
      c.close();
    },
  });

async function uploadPng(ctx: TenantContext): Promise<string> {
  const { fileId } = await storeUpload(ctx, deps, "test.image", {
    body: body(pngBytes()),
    originalName: "anh.png",
    declaredMime: "image/png",
  });
  return fileId;
}

async function notFound(p: Promise<unknown>): Promise<void> {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(NotFoundError);
}

const allow = async () => true;
const deny = async () => false;

describe("getPublicFile", () => {
  it("serves the file when the predicate allows it, passing the stored meta", async () => {
    const ctx = await makeTenantCtx(db);
    const id = await uploadPng(ctx);
    const isAllowed = vi.fn(async (meta: FileMeta) => meta.id === id);
    const file = await getPublicFile(db, deps, id, isAllowed);
    expect(isAllowed).toHaveBeenCalledWith(
      expect.objectContaining({ id, tenantId: ctx.tenantId, purpose: "test.image", mime: "image/png" }),
    );
    expect(file.meta).toMatchObject({ id, mime: "image/png", sizeBytes: pngBytes().length });
    expect(new Uint8Array(await new Response(await file.open()).arrayBuffer())).toEqual(pngBytes());
  });

  it("not allowed (e.g. unreferenced image, unpublished wedding) → NotFoundError", async () => {
    const ctx = await makeTenantCtx(db);
    const id = await uploadPng(ctx);
    await notFound(getPublicFile(db, deps, id, deny));
  });

  it("unknown, malformed, soft-deleted or unknown-purpose ids → NotFoundError without asking the predicate", async () => {
    const ctx = await makeTenantCtx(db);
    const isAllowed = vi.fn(allow);
    await notFound(getPublicFile(db, deps, randomUUID(), isAllowed));
    await notFound(getPublicFile(db, deps, "not-a-uuid", isAllowed));
    const deleted = await uploadPng(ctx);
    await softDeleteFile(ctx, deps, deleted);
    await notFound(getPublicFile(db, deps, deleted, isAllowed));
    const orphan = await uploadPng(ctx);
    await notFound(getPublicFile(db, { ...deps, purposeById: () => undefined }, orphan, isAllowed));
    expect(isAllowed).not.toHaveBeenCalled();
  });
});
