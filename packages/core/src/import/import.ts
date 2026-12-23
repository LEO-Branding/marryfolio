import { and, eq, isNull, schema, sql } from "@app/db";
import type { z } from "zod";
import { actorOf, audit } from "../audit.js";
import { InvalidStateError, NotFoundError, ValidationError } from "../errors.js";
import { openStoredFile, type FileDeps } from "../files/files.js";
import type { ImportDef } from "../module.js";
import { assertCan, type TenantContext } from "../tenancy/context.js";
import { mapHeaders, parseSpreadsheet } from "./parse.js";

export type ImportDeps = FileDeps & {
  importById: (id: string) => ImportDef<string, unknown> | undefined;
};

/** Why a row failed, as a code the web layer translates (core carries no UI language). */
export type ImportIssue = "required" | "tooShort" | "tooLong" | "wrongType" | "invalid";

export type ImportPreview = {
  total: number;
  valid: number;
  errors: { row: number; issues: ImportIssue[] }[];
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function issueCode(issue: z.core.$ZodIssue): ImportIssue {
  switch (issue.code) {
    case "too_small":
      return issue.origin === "string" && issue.minimum === 1 ? "required" : "tooShort";
    case "too_big":
      return "tooLong";
    case "invalid_type":
      return "wrongType";
    default:
      return "invalid";
  }
}

async function load(ctx: TenantContext, deps: ImportDeps, importId: string, fileId: string) {
  const def = deps.importById(importId);
  if (!def) throw new NotFoundError("import");
  // The caller creates the imported rows, so an "own" cell passes.
  assertCan(ctx, def.action, { ownsRecord: true });
  if (!UUID.test(fileId)) throw new NotFoundError("file");
  const file = await openStoredFile(ctx, deps, fileId, { purpose: "core.import", ownerUserId: ctx.userId });
  const bytes = new Uint8Array(await new Response(await file.open()).arrayBuffer());
  const { headers, rows } = await parseSpreadsheet(bytes, file.meta.mime);
  const columns = mapHeaders(def, headers);
  const results = rows.map((cells) => {
    const input = Object.fromEntries(Object.entries(columns).map(([key, at]) => [key, cells[at] ?? ""]));
    return def.rowSchema.safeParse(input);
  });
  return { def, results };
}

const issuesOf = (error: z.ZodError) => [...new Set(error.issues.map(issueCode))];

export async function previewImport(
  ctx: TenantContext,
  deps: ImportDeps,
  importId: string,
  fileId: string,
): Promise<ImportPreview> {
  const { results } = await load(ctx, deps, importId, fileId);
  const errors: ImportPreview["errors"] = [];
  results.forEach((r, i) => {
    // Row 1 is the header.
    if (!r.success) errors.push({ row: i + 2, issues: issuesOf(r.error) });
  });
  return { total: results.length, valid: results.length - errors.length, errors };
}

export async function commitImport(
  ctx: TenantContext,
  deps: ImportDeps,
  importId: string,
  fileId: string,
): Promise<{ created: number; updated: number }> {
  const { def, results } = await load(ctx, deps, importId, fileId);
  const rows: unknown[] = [];
  const invalid: { path: string; message: string }[] = [];
  results.forEach((r, i) => {
    if (r.success) rows.push(r.data);
    else invalid.push({ path: `rows.${i + 2}`, message: issuesOf(r.error).join("; ") });
  });
  if (invalid.length > 0) throw new ValidationError(invalid);

  return ctx.db.transaction(async (tx) => {
    const f = schema.files;
    // The consumed mark is what makes a double submit or a second tab commit once.
    const claimed = await tx
      .update(f)
      .set({ consumedAt: sql`now()` })
      .where(and(eq(f.id, fileId), eq(f.tenantId, ctx.tenantId), isNull(f.consumedAt)))
      .returning({ id: f.id });
    if (claimed.length === 0) throw new InvalidStateError("import_already_committed");
    const result = await def.commit({ ...ctx, db: tx }, rows);
    await audit(tx, actorOf(ctx), {
      action: "import.commit",
      targetType: "file",
      targetId: fileId,
      summary: { importId, fileId, created: result.created, updated: result.updated },
    });
    return result;
  });
}
