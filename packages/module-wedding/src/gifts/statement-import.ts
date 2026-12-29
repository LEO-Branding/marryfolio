import { createHash } from "node:crypto";
import {
  InvalidStateError,
  NotFoundError,
  ValidationError,
  actorOf,
  assertCan,
  audit,
  requireFeature,
  softDeleteFileRow,
  type TenantContext,
} from "@app/core";
import { getFileForDownload, type FileDeps } from "@app/core/files";
import { parseSpreadsheet } from "@app/core/import";
import { and, desc, eq, inArray, isNotNull, schema, sql } from "@app/db";
import { GIFTS_RECORDS } from "../features.js";
import { GUEST_SIDES, type GuestSide } from "../guests.js";
import { isUuid } from "../input.js";
import { requireWedding } from "../weddings.js";
import { GIFTS_READ, GIFTS_WRITE } from "./permissions.js";
import { matchTransferNote, normalizeNote, type NoteMatch } from "./match.js";
import { cleanText, parseStatement, type StatementParse, type StatementRow } from "./statement.js";

export const STATEMENT_PURPOSE = "gifts.statement";

export type StatementPreviewRow = StatementRow & {
  match: NoteMatch;
  guestId: string | null;
  guestName: string | null;
  duplicate: boolean;
};

export type StatementPreview = {
  fileName: string;
  /** Rows that would be credited: matched + review + duplicates. */
  total: number;
  matched: number;
  review: number;
  duplicates: number;
  skipped: number;
  errors: StatementParse["errors"];
  /** Capped at PREVIEW_ROWS for display; the counts above cover the whole file. */
  rows: StatementPreviewRow[];
};

export type GiftImportBatch = typeof schema.giftImportBatches.$inferSelect;

const PREVIEW_ROWS = 200;
const INSERT_CHUNK = 500;
const LOOKUP_CHUNK = 1000;
const NOTE_MAX = 500;
const PAYER_MAX = 200;

const ge = schema.giftEntries;
const gb = schema.giftImportBatches;
const g = schema.guests;

/**
 * The dedupe key of a statement row. A bank reference identifies the transaction; without one the
 * k-th identical row of a file keeps its own key, so two real transfers of the same amount, day and
 * note are not collapsed, while the same file imported twice maps onto the same keys.
 */
export function statementExternalRef(row: StatementRow, occurrence: number): string {
  const key = [row.date, row.amount, normalizeNote(row.note), row.bankRef ?? "#" + occurrence].join("|");
  return "stmt:" + createHash("sha256").update(key).digest("hex");
}

function externalRefs(rows: StatementRow[]): string[] {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    let occurrence = 0;
    if (row.bankRef === null) {
      const k = [row.date, row.amount, normalizeNote(row.note)].join("|");
      occurrence = seen.get(k) ?? 0;
      seen.set(k, occurrence + 1);
    }
    return statementExternalRef(row, occurrence);
  });
}

type KnownGuest = { id: string; name: string; side: GuestSide };

async function guestsByCode(db: TenantContext["db"], tenantId: string): Promise<Map<string, KnownGuest>> {
  const rows = await db
    .select({ id: g.id, name: g.displayName, side: g.side, code: g.inviteCode })
    .from(g)
    .where(and(eq(g.tenantId, tenantId), isNotNull(g.inviteCode)));
  return new Map(rows.map((r) => [r.code!, { id: r.id, name: r.name, side: r.side as GuestSide }]));
}

async function existingRefs(db: TenantContext["db"], tenantId: string, refs: string[]): Promise<Set<string>> {
  const found = new Set<string>();
  for (let i = 0; i < refs.length; i += LOOKUP_CHUNK) {
    const rows = await db
      .select({ ref: ge.externalRef })
      .from(ge)
      .where(and(eq(ge.tenantId, tenantId), inArray(ge.externalRef, refs.slice(i, i + LOOKUP_CHUNK))));
    for (const r of rows) if (r.ref !== null) found.add(r.ref);
  }
  return found;
}

/** The suggested or matched guest of a row, if the note names one of the tenant's codes. */
function guestOf(match: NoteMatch, guests: Map<string, KnownGuest>): KnownGuest | null {
  return match.kind === "code" || match.kind === "suggested" ? (guests.get(match.code) ?? null) : null;
}

async function loadStatement(ctx: TenantContext, deps: FileDeps, fileId: string) {
  // getFileForDownload turns a refused action into NotFoundError, so the viewer's 403 is decided here.
  assertCan(ctx, GIFTS_WRITE);
  await requireFeature(ctx, GIFTS_RECORDS);
  if (!isUuid(fileId)) throw new NotFoundError("file");
  const file = await getFileForDownload(ctx, deps, fileId);
  // Only the uploader works on a statement: it holds the couple's whole account activity.
  if (file.meta.purpose !== STATEMENT_PURPOSE || file.meta.ownerUserId !== ctx.userId) {
    throw new NotFoundError("file");
  }
  const bytes = new Uint8Array(await new Response(await file.open()).arrayBuffer());
  const sheet = await parseSpreadsheet(bytes, file.meta.mime, { ragged: true });
  return { meta: file.meta, parsed: parseStatement(sheet) };
}

export async function previewStatement(ctx: TenantContext, deps: FileDeps, fileId: string): Promise<StatementPreview> {
  const { meta, parsed } = await loadStatement(ctx, deps, fileId);
  const guests = await guestsByCode(ctx.db, ctx.tenantId);
  const known = new Set(guests.keys());
  const refs = externalRefs(parsed.rows);
  const stored = await existingRefs(ctx.db, ctx.tenantId, refs);
  const inFile = new Set<string>();
  let matched = 0;
  let review = 0;
  let duplicates = 0;
  const rows: StatementPreviewRow[] = [];
  parsed.rows.forEach((row, i) => {
    const ref = refs[i]!;
    const duplicate = stored.has(ref) || inFile.has(ref);
    inFile.add(ref);
    const match = matchTransferNote(row.note, known);
    const guest = guestOf(match, guests);
    if (duplicate) duplicates++;
    else if (match.kind === "code" && guest) matched++;
    else review++;
    if (rows.length < PREVIEW_ROWS) {
      rows.push({ ...row, match, guestId: guest?.id ?? null, guestName: guest?.name ?? null, duplicate });
    }
  });
  return {
    fileName: meta.originalName,
    total: parsed.rows.length,
    matched,
    review,
    duplicates,
    skipped: parsed.skipped,
    errors: parsed.errors,
    rows,
  };
}

export async function commitStatement(
  ctx: TenantContext,
  deps: FileDeps,
  fileId: string,
  side: GuestSide,
): Promise<{ batchId: string; created: number; matched: number; review: number; duplicates: number }> {
  const { meta, parsed } = await loadStatement(ctx, deps, fileId);
  if (!(GUEST_SIDES as readonly string[]).includes(side)) {
    throw new ValidationError([{ path: "side", message: "invalid" }]);
  }
  const refs = externalRefs(parsed.rows);

  return ctx.db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('gifts.import:' || ${ctx.tenantId}::text))`);
    const [already] = await tx
      .select({ id: gb.id })
      .from(gb)
      .where(and(eq(gb.tenantId, ctx.tenantId), eq(gb.fileId, fileId)));
    if (already) throw new InvalidStateError("statement_already_imported");

    const wedding = await requireWedding(tx, ctx.tenantId);
    const guests = await guestsByCode(tx, ctx.tenantId);
    const known = new Set(guests.keys());
    const stored = await existingRefs(tx, ctx.tenantId, refs);

    const [batch] = await tx
      .insert(gb)
      .values({
        tenantId: ctx.tenantId,
        weddingId: wedding.id,
        fileName: meta.originalName,
        fileId,
        rowCount: 0,
        createdBy: ctx.userId,
      })
      .returning();

    // Rows already stored are dropped up front; onConflictDoNothing still guards a concurrent writer.
    const values: (typeof ge.$inferInsert)[] = [];
    parsed.rows.forEach((row, i) => {
      if (stored.has(refs[i]!)) return;
      const match = matchTransferNote(row.note, known);
      const guest = guestOf(match, guests);
      const confirmed = match.kind === "code" && guest !== null;
      values.push({
        tenantId: ctx.tenantId,
        weddingId: wedding.id,
        guestId: guest?.id ?? null,
        amount: row.amount,
        currency: "VND",
        method: "transfer",
        receivedOn: row.date,
        side: confirmed && guest.side !== "both" ? guest.side : side,
        source: "import",
        importBatchId: batch!.id,
        status: confirmed ? "confirmed" : "needs_review",
        matchedBy: confirmed ? "code" : null,
        payerName: row.payerName === null ? null : cleanText(row.payerName, PAYER_MAX) || null,
        bankNote: cleanText(row.note, NOTE_MAX),
        externalRef: refs[i]!,
      });
    });

    let matched = 0;
    let review = 0;
    for (let i = 0; i < values.length; i += INSERT_CHUNK) {
      const inserted = await tx
        .insert(ge)
        .values(values.slice(i, i + INSERT_CHUNK))
        .onConflictDoNothing({ target: [ge.tenantId, ge.externalRef] })
        .returning({ status: ge.status });
      for (const r of inserted) {
        if (r.status === "confirmed") matched++;
        else review++;
      }
    }
    const created = matched + review;
    const duplicates = parsed.rows.length - created;
    await tx
      .update(gb)
      .set({ rowCount: created })
      .where(and(eq(gb.tenantId, ctx.tenantId), eq(gb.id, batch!.id)));
    await audit(tx, actorOf(ctx), {
      action: "gift.import",
      targetType: "gift_import",
      targetId: batch!.id,
      summary: { batchId: batch!.id, created, matched, review, duplicates },
    });
    return { batchId: batch!.id, created, matched, review, duplicates };
  });
}

export async function listImportBatches(
  ctx: TenantContext,
): Promise<(GiftImportBatch & { entries: number; review: number; confirmed: number })[]> {
  assertCan(ctx, GIFTS_READ);
  const rows = await ctx.db
    .select({
      batch: gb,
      entries: sql<number>`count(${ge.id})::int`,
      review: sql<number>`(count(${ge.id}) filter (where ${ge.status} = 'needs_review'))::int`,
      confirmed: sql<number>`(count(${ge.id}) filter (where ${ge.status} = 'confirmed'))::int`,
    })
    .from(gb)
    .leftJoin(ge, and(eq(ge.tenantId, gb.tenantId), eq(ge.importBatchId, gb.id)))
    .where(eq(gb.tenantId, ctx.tenantId))
    .groupBy(gb.id)
    .orderBy(desc(gb.createdAt), desc(gb.id));
  return rows.map((r) => ({ ...r.batch, entries: r.entries, review: r.review, confirmed: r.confirmed }));
}

/** Undo: the whole import goes, reviewed rows included; manual entries are never touched. */
export async function deleteImportBatch(ctx: TenantContext, batchId: string): Promise<void> {
  assertCan(ctx, GIFTS_WRITE);
  if (!isUuid(batchId)) throw new NotFoundError("import_batch");
  await ctx.db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('gifts.import:' || ${ctx.tenantId}::text))`);
    const [batch] = await tx
      .select()
      .from(gb)
      .where(and(eq(gb.tenantId, ctx.tenantId), eq(gb.id, batchId)))
      .for("update");
    if (!batch) throw new NotFoundError("import_batch");
    // The batch FK is RESTRICT, so the entries go first, whatever their status.
    const removed = await tx
      .delete(ge)
      .where(and(eq(ge.tenantId, ctx.tenantId), eq(ge.importBatchId, batchId)))
      .returning({ status: ge.status });
    await tx.delete(gb).where(and(eq(gb.tenantId, ctx.tenantId), eq(gb.id, batchId)));
    if (batch.fileId !== null) await softDeleteFileRow(tx, ctx, batch.fileId);
    await audit(tx, actorOf(ctx), {
      action: "gift.importUndo",
      targetType: "gift_import",
      targetId: batchId,
      summary: { batchId, entries: removed.length, confirmed: removed.filter((r) => r.status === "confirmed").length },
    });
  });
}
