import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq, schema } from "@app/db";
import { z } from "zod";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ForbiddenError, InvalidStateError, NotFoundError, ValidationError } from "../errors.js";
import { storeUpload } from "../files/files.js";
import { LocalDiskStorage } from "../files/local-disk.js";
import { MIME_SETS } from "../files/mime-sets.js";
import { CORE_ACTIONS, type ImportDef } from "../module.js";
import type { TenantContext } from "../tenancy/context.js";
import { createPolicy, type Policy } from "../tenancy/policy.js";
import { addMember, closeTestDb, ctxAs, makeTenantCtx, testDb } from "../test/db.js";
import { commitImport, previewImport, type ImportDeps } from "./import.js";

const db = testDb();
let root: string;
let deps: ImportDeps;
let failCommit = false;

type Act = (typeof CORE_ACTIONS)[number] | "imp.run";
const cells = (v: boolean) =>
  Object.fromEntries(CORE_ACTIONS.map((a) => [a, v])) as Record<(typeof CORE_ACTIONS)[number], boolean>;
const POLICY = createPolicy<"admin" | "member" | "guest", Act>({
  roles: ["admin", "member", "guest"],
  matrix: {
    admin: { ...cells(true), "imp.run": true },
    member: { ...cells(false), "imp.run": "own" },
    guest: { ...cells(false), "imp.run": false },
  },
}) as Policy<string, string>;

// Core owns no free-form table, so the test import writes one mail_templates row per title.
const sink = schema.mailTemplates;
const def: ImportDef<string, { title: string }> = {
  id: "t.titles",
  label: "Titles",
  action: "imp.run",
  columns: [{ key: "title", headers: ["tieu de"] }],
  rowSchema: z.object({ title: z.string().min(1).max(10) }),
  async commit(txCtx, rows) {
    for (const r of rows) {
      await txCtx.db
        .insert(sink)
        .values({ tenantId: txCtx.tenantId, key: `t.${r.title}`, subject: r.title, body: "" });
    }
    if (failCommit) throw new Error("boom");
    return { created: rows.length, updated: 0 };
  },
};

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "import-int-"));
  deps = {
    storage: new LocalDiskStorage(root),
    purposeById: (id) =>
      id === "core.import"
        ? {
            id,
            maxBytes: 5_000_000,
            mimes: MIME_SETS.spreadsheet,
            writeAction: "settings.manage",
            readAction: "settings.manage",
          }
        : undefined,
    importById: (id) => (id === def.id ? def : undefined),
  };
});
afterAll(async () => {
  await closeTestDb();
  await rm(root, { recursive: true, force: true });
});

const upload = async (ctx: TenantContext, text: string) => {
  const data = new TextEncoder().encode(text);
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(data);
      c.close();
    },
  });
  const { fileId } = await storeUpload(
    ctx,
    deps,
    "core.import",
    { body, originalName: "a.csv", declaredMime: "text/csv" },
    { writeActionOverride: "imp.run" },
  );
  return fileId;
};
const rowCount = async (ctx: TenantContext) =>
  (await db.select().from(sink).where(eq(sink.tenantId, ctx.tenantId))).length;
const auditRows = async (ctx: TenantContext) =>
  (await db.select().from(schema.auditEvents).where(eq(schema.auditEvents.tenantId, ctx.tenantId))).filter(
    (r) => r.action === "import.commit",
  );

describe("import", () => {
  it("preview reports 1-based sheet rows with Vietnamese messages", async () => {
    const ctx = await makeTenantCtx(db, POLICY);
    const id = await upload(ctx, "Tiêu đề\nA\n\nthis title is far too long\n");
    expect(await previewImport(ctx, deps, def.id, id)).toEqual({
      total: 3,
      valid: 1,
      errors: [
        { row: 3, issues: ["required"] },
        { row: 4, issues: ["tooLong"] },
      ],
    });
  });

  it("empty title reports required", async () => {
    const ctx = await makeTenantCtx(db, POLICY);
    const id = await upload(ctx, "tieu de,ghi chu\n,x\nok,y\n");
    const p = await previewImport(ctx, deps, def.id, id);
    expect(p.errors).toEqual([{ row: 2, issues: ["required"] }]);
  });

  it("a missing column is a ValidationError", async () => {
    const ctx = await makeTenantCtx(db, POLICY);
    const id = await upload(ctx, "other\nA\n");
    await expect(previewImport(ctx, deps, def.id, id)).rejects.toBeInstanceOf(ValidationError);
  });

  it("import is all-or-nothing", async () => {
    const ctx = await makeTenantCtx(db, POLICY);
    const id = await upload(ctx, "tieu de\nA\nB\n\nC\n");
    await expect(commitImport(ctx, deps, def.id, id)).rejects.toBeInstanceOf(ValidationError);
    expect(await rowCount(ctx)).toBe(0);
    expect(await auditRows(ctx)).toHaveLength(0);
  });

  it("commit that throws rolls back", async () => {
    const ctx = await makeTenantCtx(db, POLICY);
    const id = await upload(ctx, "tieu de\nA\nB\n");
    failCommit = true;
    try {
      await expect(commitImport(ctx, deps, def.id, id)).rejects.toThrow("boom");
    } finally {
      failCommit = false;
    }
    expect(await rowCount(ctx)).toBe(0);
    expect(await auditRows(ctx)).toHaveLength(0);
    // The consumed mark rolled back with the rows, so the same file commits once the cause is fixed.
    expect(await commitImport(ctx, deps, def.id, id)).toEqual({ created: 2, updated: 0 });
  });

  it("success writes audit with counts", async () => {
    const ctx = await makeTenantCtx(db, POLICY);
    const id = await upload(ctx, "Tiêu đề\nA\nB\n");
    expect(await commitImport(ctx, deps, def.id, id)).toEqual({ created: 2, updated: 0 });
    expect(await rowCount(ctx)).toBe(2);
    const [row] = await auditRows(ctx);
    expect(row).toMatchObject({
      actorUserId: ctx.userId,
      summary: { importId: def.id, fileId: id, created: 2, updated: 0 },
    });
  });

  it("member with an own cell can import", async () => {
    const admin = await makeTenantCtx(db, POLICY);
    const member = await addMember(admin, "member");
    const id = await upload(member, "tieu de\nA\n");
    expect(await commitImport(member, deps, def.id, id)).toEqual({ created: 1, updated: 0 });
  });

  it("member without the import action is forbidden", async () => {
    const admin = await makeTenantCtx(db, POLICY);
    const id = await upload(admin, "tieu de\nA\n");
    const guest = ctxAs(admin, admin.userId, "guest");
    await expect(previewImport(guest, deps, def.id, id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(commitImport(guest, deps, def.id, id)).rejects.toBeInstanceOf(ForbiddenError);
    expect(await rowCount(admin)).toBe(0);
  });

  it("another user's import file is rejected", async () => {
    const admin = await makeTenantCtx(db, POLICY);
    const other = await addMember(admin, "admin");
    const id = await upload(admin, "tieu de\nA\n");
    await expect(previewImport(other, deps, def.id, id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(commitImport(other, deps, def.id, id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(commitImport(admin, deps, def.id, "not-a-uuid")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("a file uploaded in another tenant is NotFound even for a user who belongs to both", async () => {
    const inB = await makeTenantCtx(db, POLICY);
    const a = await makeTenantCtx(db, POLICY);
    await db.insert(schema.memberships).values({ tenantId: a.tenantId, userId: inB.userId, role: "admin" });
    const inA = ctxAs(a, inB.userId, "admin");
    const id = await upload(inB, "tieu de\nA\n");
    await expect(previewImport(inA, deps, def.id, id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(commitImport(inA, deps, def.id, id)).rejects.toBeInstanceOf(NotFoundError);
    expect(await rowCount(inA)).toBe(0);
    // Untouched in its own tenant: still commits there.
    expect(await commitImport(inB, deps, def.id, id)).toEqual({ created: 1, updated: 0 });
  });

  it("double commit of the same file is refused", async () => {
    const ctx = await makeTenantCtx(db, POLICY);
    const id = await upload(ctx, "tieu de\nA\nB\n");
    const results = await Promise.allSettled([
      commitImport(ctx, deps, def.id, id),
      commitImport(ctx, deps, def.id, id),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const failed = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(failed.reason).toBeInstanceOf(InvalidStateError);
    expect((failed.reason as InvalidStateError).code).toBe("import_already_committed");
    expect(await rowCount(ctx)).toBe(2);
    await expect(commitImport(ctx, deps, def.id, id)).rejects.toMatchObject({ code: "import_already_committed" });
    expect(await rowCount(ctx)).toBe(2);
  });

  it("unknown import id is not found", async () => {
    const ctx = await makeTenantCtx(db, POLICY);
    const id = await upload(ctx, "tieu de\nA\n");
    await expect(previewImport(ctx, deps, "nope", id)).rejects.toBeInstanceOf(NotFoundError);
  });
});
