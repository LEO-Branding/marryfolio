import { createHash, randomUUID } from "node:crypto";
import { and, eq, isNull, schema, sql } from "@app/db";
import { fileTypeFromFile, fileTypeFromStream } from "file-type";
import { requireFeature } from "../entitlements.js";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors.js";
import type { FileMeta, FilePurposeDef } from "../module.js";
import { safeErr } from "../safe-err.js";
import { assertCan, type TenantContext } from "../tenancy/context.js";
import { SNIFF_BYTES, sniffMime } from "./mime.js";
import { softDeleteFileRow } from "./soft-delete.js";
import type { FileStorage } from "./storage.js";

export const DEFAULT_TENANT_QUOTA_BYTES = 2048 * 1024 * 1024;

export type FileDeps = {
  storage: FileStorage;
  purposeById: (id: string) => FilePurposeDef<string> | undefined;
  /** Per-tenant byte cap over every `files` row, soft-deleted included. A function so a malformed env var fails the upload, not the module load. */
  quotaBytes?: () => number;
  log?: { error: (obj: object, msg: string) => void };
};

type ByteRange = { start: number; end: number };
export type StoredFile = {
  meta: FileMeta;
  open(range?: ByteRange): Promise<ReadableStream<Uint8Array>>;
};

const MAX_NAME_CHARS = 200;

function sanitizeName(name: string): string {
  const clean = Array.from(name, (ch) => {
    const c = ch.charCodeAt(0);
    return ch === "/" || ch === "\\" || c < 0x20 || c === 0x7f ? "_" : ch;
  })
    .join("")
    .trim();
  return Array.from(clean).slice(0, MAX_NAME_CHARS).join("") || "file";
}

async function wholeFileMime(storage: FileStorage, key: string): Promise<string | undefined> {
  const local = storage.pathOf?.(key);
  if (local) return (await fileTypeFromFile(local))?.mime;
  const stream = await storage.get(key);
  try {
    return (await fileTypeFromStream(stream))?.mime;
  } finally {
    // Release the underlying handle so a following remove() is not blocked.
    await stream.cancel().catch(() => undefined);
  }
}

const quotaExceeded = () => new ValidationError([{ path: "file", message: "quota_exceeded" }]);

async function tenantUsedBytes(db: TenantContext["db"], tenantId: string): Promise<number> {
  const f = schema.files;
  const [row] = await db
    .select({ used: sql<string>`coalesce(sum(${f.sizeBytes}), 0)` })
    .from(f)
    .where(eq(f.tenantId, tenantId));
  return Number(row?.used ?? 0);
}

/** Stored size/hash are measured on the bytes that reach storage, not trusted from any header. */
async function* metered(
  body: ReadableStream<Uint8Array>,
  maxBytes: number,
  quotaRemaining: number,
  sink: { size: number; hash: ReturnType<typeof createHash>; head: Uint8Array[]; headLen: number },
): AsyncGenerator<Uint8Array> {
  const reader = body.getReader();
  let finished = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        finished = true;
        return;
      }
      sink.size += value.byteLength;
      if (sink.size > maxBytes) throw new ValidationError([{ path: "file", message: "too_large" }]);
      if (sink.size > quotaRemaining) throw quotaExceeded();
      sink.hash.update(value);
      if (sink.headLen < SNIFF_BYTES) {
        sink.head.push(value);
        sink.headLen += value.byteLength;
      }
      yield value;
    }
  } finally {
    if (!finished) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export async function storeUpload(
  ctx: TenantContext,
  deps: FileDeps,
  purposeId: string,
  input: { body: ReadableStream<Uint8Array>; originalName: string; declaredMime: string },
  opts?: { writeActionOverride?: string },
): Promise<{ fileId: string }> {
  const purpose = deps.purposeById(purposeId);
  if (!purpose) throw new ValidationError([{ path: "purpose", message: "unknown_purpose" }]);
  // The uploader owns the file they are creating, so an "own" cell passes.
  assertCan(ctx, opts?.writeActionOverride ?? purpose.writeAction, { ownsRecord: true });
  if (purpose.feature !== undefined) await requireFeature(ctx, purpose.feature);

  const quota = deps.quotaBytes?.() ?? DEFAULT_TENANT_QUOTA_BYTES;
  const remaining = quota - (await tenantUsedBytes(ctx.db, ctx.tenantId));
  if (remaining <= 0) throw quotaExceeded();

  const fileId = randomUUID();
  const key = `${ctx.tenantId}/${fileId.slice(0, 2)}/${fileId}`;
  const sink = { size: 0, hash: createHash("sha256"), head: [] as Uint8Array[], headLen: 0 };
  try {
    await deps.storage.put(key, metered(input.body, purpose.maxBytes, remaining, sink));
    const head = Buffer.concat(sink.head).subarray(0, SNIFF_BYTES);
    const mime = await sniffMime({
      head,
      declared: input.declaredMime,
      fileName: input.originalName,
      allowed: purpose.mimes,
      whole: () => wholeFileMime(deps.storage, key),
    });
    const sha256 = sink.hash.digest("hex");
    await ctx.db.transaction(async (tx) => {
      // Serialises uploads of one tenant so two that each fit alone cannot both pass the final check.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${ctx.tenantId}))`);
      if ((await tenantUsedBytes(tx, ctx.tenantId)) + sink.size > quota) throw quotaExceeded();
      await tx.insert(schema.files).values({
        id: fileId,
        tenantId: ctx.tenantId,
        ownerUserId: ctx.userId,
        purpose: purposeId,
        originalName: sanitizeName(input.originalName),
        mime,
        sizeBytes: sink.size,
        sha256,
        storageKey: key,
      });
    });
  } catch (err) {
    // A failed upload leaves no blob. A failing cleanup must not hide the original error.
    await deps.storage.remove(key).catch((rmErr: unknown) => {
      deps.log?.error({ err: safeErr(rmErr), key }, "upload cleanup failed: blob left on disk");
    });
    throw err;
  }
  return { fileId };
}

async function loadLive(ctx: TenantContext, fileId: string) {
  const f = schema.files;
  const [row] = await ctx.db
    .select()
    .from(f)
    .where(and(eq(f.id, fileId), eq(f.tenantId, ctx.tenantId), isNull(f.deletedAt)));
  if (!row) throw new NotFoundError("file");
  return row;
}

export function toStored(deps: FileDeps, row: typeof schema.files.$inferSelect): StoredFile {
  const meta: FileMeta = {
    id: row.id,
    tenantId: row.tenantId,
    purpose: row.purpose,
    originalName: row.originalName,
    mime: row.mime,
    sizeBytes: row.sizeBytes,
    createdAt: row.createdAt,
    ownerUserId: row.ownerUserId,
  };
  return { meta, open: (range) => deps.storage.get(row.storageKey, range) };
}

/**
 * Internal (not in the package index): checks tenant, not deleted, purpose and owner only, for a
 * caller (the import runner) that has already authorised the action itself.
 */
export async function openStoredFile(
  ctx: TenantContext,
  deps: FileDeps,
  fileId: string,
  check: { purpose: string; ownerUserId: string },
): Promise<StoredFile> {
  const row = await loadLive(ctx, fileId);
  if (row.purpose !== check.purpose || row.ownerUserId !== check.ownerUserId) {
    throw new NotFoundError("file");
  }
  return toStored(deps, row);
}

/** Every failure is NotFoundError so a caller cannot tell "exists but not yours" from "missing". */
export async function getFileForDownload(
  ctx: TenantContext,
  deps: FileDeps,
  fileId: string,
): Promise<StoredFile> {
  const row = await loadLive(ctx, fileId);
  const purpose = deps.purposeById(row.purpose);
  if (!purpose) throw new NotFoundError("file");
  const file = toStored(deps, row);
  try {
    assertCan(ctx, purpose.readAction, { ownsRecord: row.ownerUserId === ctx.userId });
  } catch (err) {
    if (err instanceof ForbiddenError) throw new NotFoundError("file");
    throw err;
  }
  if (purpose.canRead && !(await purpose.canRead(ctx, file.meta))) throw new NotFoundError("file");
  return file;
}

/** The blob stays: the base has no retention job. */
export async function softDeleteFile(ctx: TenantContext, deps: FileDeps, fileId: string): Promise<void> {
  const row = await loadLive(ctx, fileId);
  const purpose = deps.purposeById(row.purpose);
  if (!purpose) throw new NotFoundError("file");
  assertCan(ctx, purpose.writeAction, { ownsRecord: row.ownerUserId === ctx.userId });
  await ctx.db.transaction(async (tx) => {
    // A concurrent delete won: nothing to audit twice.
    if (!(await softDeleteFileRow(tx, ctx, fileId))) throw new NotFoundError("file");
  });
}
