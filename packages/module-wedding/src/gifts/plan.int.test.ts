import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { ForbiddenError, type Entitlements, type TenantContext } from "@app/core";
import { LocalDiskStorage, storeUpload, type FileDeps } from "@app/core/files";
import { addMember, closeTestDb, testDb } from "@app/core/test";
import { asc, eq, schema } from "@app/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { upsertEvent } from "../events.js";
import { createGuest } from "../guests.js";
import * as printPublic from "../print/index.js";
import { weddingCtx } from "../test-support.js";
import { guestAttendance, setAttendance } from "./attendance.js";
import { createGiftEntry, deleteGiftEntry, getGiftEntry, listGiftEntries, updateGiftEntry } from "./entries.js";
import { giftExports } from "./export.js";
import * as giftsPublic from "./index.js";
import { giftsModule } from "./module.js";
import { listReviewQueue, resolveReviewItem } from "./review.js";
import { commitStatement, deleteImportBatch, listImportBatches, previewStatement } from "./statement-import.js";
import { giftSummary } from "./summary.js";

const db = testDb();
let root: string;
let deps: FileDeps;

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "gift-plan-int-"));
  const purposes = giftsModule.filePurposes ?? [];
  deps = { storage: new LocalDiskStorage(root), purposeById: (id) => purposes.find((p) => p.id === id) };
});
afterAll(async () => {
  await closeTestDb();
  await rm(root, { recursive: true, force: true });
});

const without: Entitlements = { has: async () => false };
const lacking = (ctx: TenantContext): TenantContext => ({ ...ctx, entitlements: without });
const codeOf = async (p: Promise<unknown>) => {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(ForbiddenError);
  return (err as ForbiddenError).code;
};

const STATEMENT = [
  "Ngày giao dịch,Số tiền ghi có,Số tiền ghi nợ,Nội dung,Số tham chiếu,Tên người chuyển",
  "03/02/2027,200000,,chuc mung hanh phuc,,LE C",
  "",
].join("\n");

async function uploadStatement(ctx: TenantContext): Promise<string> {
  const data = new TextEncoder().encode(STATEMENT);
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

/** A ledger recorded while the workspace had the feature: a manual gift, an imported row in review, a check-in. */
async function recorded() {
  const { admin } = await weddingCtx(db);
  const event = await upsertEvent(admin, { kind: "vn_tiec_cuoi", startsAt: new Date("2027-05-01T10:00:00Z") });
  const guest = await createGuest(admin, { displayName: "Lan", eventIds: [event.id] });
  const manual = await createGiftEntry(admin, { guestId: guest.id, amount: 500000, method: "cash" });
  const { batchId } = await commitStatement(admin, deps, await uploadStatement(admin), "both");
  const [review] = await listReviewQueue(admin);
  await setAttendance(admin, guest.id, event.id, true);
  return { admin, event, guest, manual, batchId, reviewId: review!.id, pendingFileId: await uploadStatement(admin) };
}
type Recorded = Awaited<ReturnType<typeof recorded>>;

async function stored(tenantId: string) {
  const ge = schema.giftEntries;
  const gb = schema.giftImportBatches;
  const gev = schema.guestEvents;
  return {
    entries: await db.select().from(ge).where(eq(ge.tenantId, tenantId)).orderBy(asc(ge.id)),
    batches: await db.select().from(gb).where(eq(gb.tenantId, tenantId)).orderBy(asc(gb.id)),
    attendance: await db.select().from(gev).where(eq(gev.tenantId, tenantId)).orderBy(asc(gev.id)),
  };
}

// Each call that needs the feature, once on real data and once on input it would reject, to fix the check order.
const REFUSED: Record<string, (ctx: TenantContext, r: Recorded) => (() => Promise<unknown>)[]> = {
  createGiftEntry: (ctx, r) => [
    () => createGiftEntry(ctx, { guestId: r.guest.id, amount: 1000, method: "cash" }),
    () => createGiftEntry(ctx, { guestId: "nope", amount: -1, method: "cash" }),
  ],
  updateGiftEntry: (ctx, r) => [
    () => updateGiftEntry(ctx, r.manual.id, { amount: 1000, method: "cash" }),
    () => updateGiftEntry(ctx, "nope", { amount: -1, method: "cash" }),
  ],
  resolveReviewItem: (ctx, r) => [
    () => resolveReviewItem(ctx, r.reviewId, { kind: "ignore" }),
    () => resolveReviewItem(ctx, "nope", { kind: "ignore" }),
  ],
  previewStatement: (ctx, r) => [() => previewStatement(ctx, deps, r.pendingFileId), () => previewStatement(ctx, deps, "nope")],
  commitStatement: (ctx, r) => [
    () => commitStatement(ctx, deps, r.pendingFileId, "both"),
    () => commitStatement(ctx, deps, "nope", "both"),
  ],
  setAttendance: (ctx, r) => [
    () => setAttendance(ctx, r.guest.id, r.event.id, false),
    () => setAttendance(ctx, "nope", "nope", true),
  ],
};

describe("gift ledger without gifts.records", () => {
  it.each(Object.keys(REFUSED))("%s is refused and writes nothing", async (name) => {
    const r = await recorded();
    const before = await stored(r.admin.tenantId);
    for (const call of REFUSED[name]!(lacking(r.admin), r)) {
      expect(await codeOf(call())).toBe("feature_not_in_plan");
    }
    expect(await stored(r.admin.tenantId)).toEqual(before);
  });

  it.each(Object.keys(REFUSED))("%s gives a viewer the role refusal, not the plan one", async (name) => {
    const r = await recorded();
    const viewer = await addMember(r.admin, "viewer");
    for (const call of REFUSED[name]!(lacking(viewer), r)) {
      expect(await codeOf(call())).toBe("forbidden");
    }
  });

  it("reading, exporting and deleting stay open", async () => {
    const r = await recorded();
    const ctx = lacking(r.admin);
    expect(await listGiftEntries(ctx)).toHaveLength(2);
    expect(await getGiftEntry(ctx, r.manual.id)).toMatchObject({ amount: 500000 });
    expect((await giftSummary(ctx)).reviewCount).toBe(1);
    expect(await listReviewQueue(ctx)).toHaveLength(1);
    expect(await listImportBatches(ctx)).toHaveLength(1);
    expect((await guestAttendance(ctx, r.guest.id)).get(r.event.id)).toBeInstanceOf(Date);
    expect(giftExports.map((e) => e.id)).toEqual(["gifts.all", "gifts.ledger"]);
    for (const e of giftExports) expect((await e.rows(ctx)).length, e.id).toBeGreaterThan(0);
    await deleteGiftEntry(ctx, r.manual.id);
    await deleteImportBatch(ctx, r.batchId);
    expect(await listGiftEntries(r.admin)).toEqual([]);
    expect(await listImportBatches(r.admin)).toEqual([]);
  });

  it("a statement upload is refused and stores no file and no row", async () => {
    const { admin } = await weddingCtx(db);
    const blobs = async () =>
      (await readdir(root, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).length;
    const before = await blobs();
    expect(await codeOf(uploadStatement(lacking(admin)))).toBe("feature_not_in_plan");
    expect(await blobs()).toBe(before);
    expect(await db.select().from(schema.files).where(eq(schema.files.tenantId, admin.tenantId))).toEqual([]);
  });
});

// loadPrintSource's own check is tested with the print code.
const GATED = [...Object.keys(REFUSED), "loadPrintSource"];
const OPEN = [
  "assignMissingInviteCodes",
  "deleteGiftEntry",
  "deleteImportBatch",
  "findGuestByInviteCode",
  "getGiftEntry",
  "giftSummary",
  "guestAttendance",
  "listGiftEntries",
  "listImportBatches",
  "listReviewQueue",
];

/** The names of the public functions of an index file whose first parameter is a TenantContext. */
async function contextFunctions(dir: string, publicModule: object): Promise<string[]> {
  const index = await readFile(path.join(dir, "index.ts"), "utf8");
  const sourceOf = new Map<string, string>();
  for (const [, names, from] of index.matchAll(/export\s*\{([^}]*)\}\s*from\s*"([^"]+)"/g)) {
    for (const name of names!.split(",")) sourceOf.set(name.trim(), from!.replace(/\.js$/, ".ts"));
  }
  const out: string[] = [];
  for (const [name, value] of Object.entries(publicModule)) {
    if (typeof value !== "function") continue;
    const from = sourceOf.get(name);
    expect(from, `${name}: re-export it by name so it can be classified`).toBeDefined();
    const source = await readFile(path.resolve(dir, from!), "utf8");
    const declared = new RegExp(`export (?:async )?function ${name}\\b[^(]*\\(\\s*(\\w+)?(\\s*:\\s*TenantContext\\b)?`).exec(
      source,
    );
    expect(declared, `${name}: declare it as an exported function so it can be classified`).not.toBeNull();
    if (declared![2]) out.push(name);
  }
  return out;
}

describe("plan classification", () => {
  it("every gifts and print function that takes a TenantContext is listed as gated or open", async () => {
    const here = import.meta.dirname;
    const found = [
      ...(await contextFunctions(here, giftsPublic)),
      ...(await contextFunctions(path.join(here, "../print"), printPublic)),
    ];
    expect(found.sort()).toEqual([...GATED, ...OPEN].sort());
  });

  it("the unchecked recorder is not exported", () => {
    expect(Object.keys(giftsPublic)).not.toContain("recordGiftEntry");
  });
});
