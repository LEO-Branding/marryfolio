import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ ctx: undefined as unknown, cookie: undefined as string | undefined }));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => (state.cookie === undefined ? undefined : { value: state.cookie }) }),
}));
vi.mock("@/lib/server", () => ({
  db: {},
  env: { BETTER_AUTH_URL: "https://app.example.test/" },
  logger: { error: vi.fn(), warn: vi.fn() },
}));
vi.mock("@/lib/admin-guard", () => ({ requirePlatformAdmin: vi.fn() }));
vi.mock("@/lib/context", () => ({ getContext: async () => state.ctx }));
// redirect() is control flow thrown as an error; the stub keeps that shape so unstable_rethrow lets it through.
vi.mock("next/navigation", () => ({
  redirect: (to: string): never => {
    throw new Error(`REDIRECT:${to}`);
  },
  unstable_rethrow: (err: unknown) => {
    if (err instanceof Error && err.message.startsWith("REDIRECT:")) throw err;
  },
}));
let deps: FileDeps;
vi.mock("@/lib/api-context", () => ({
  get fileDeps() {
    return deps;
  },
}));

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { filePurposeById, policy } from "@app/app-config";
import type { TenantContext } from "@app/core";
import { LocalDiskStorage, storeUpload, type FileDeps } from "@app/core/files";
import { addMember, closeTestDb, makeTenantCtx, testDb } from "@app/core/test";
import { createGuest, createWedding, upsertEvent } from "@app/module-wedding";
import { createGiftEntry, getGiftEntry, guestAttendance, listGiftEntries } from "@app/module-wedding/gifts";
import {
  checkInAction,
  commitStatementAction,
  createGiftAction,
  deleteBatchAction,
  deleteGiftAction,
  receptionGiftAction,
  receptionLookupAction,
  resolveReviewAction,
  updateGiftAction,
} from "./actions";

const db = testDb();
let root: string;

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "web-gifts-"));
  deps = { storage: new LocalDiskStorage(root), purposeById: filePurposeById };
});
afterAll(async () => {
  await closeTestDb();
  await rm(root, { recursive: true, force: true });
});
beforeEach(() => {
  state.ctx = undefined;
  state.cookie = undefined;
});

async function liveWedding(): Promise<TenantContext> {
  const admin = await makeTenantCtx(db, policy, "admin");
  await createWedding(admin, { market: "vn", slug: `w-${randomUUID().slice(0, 8)}`, title: "Đám cưới" });
  await upsertEvent(admin, { kind: "vn_tiec_cuoi", startsAt: new Date("2027-05-01T10:00:00Z") });
  state.ctx = admin;
  return admin;
}

const form = (entries: [string, string][]) => {
  const f = new FormData();
  for (const [k, v] of entries) f.append(k, v);
  return f;
};

const base: [string, string][] = [
  ["amount", "500.000"],
  ["currency", "VND"],
  ["method", "cash"],
  ["receivedOn", "2027-05-01"],
  ["side", "groom"],
  ["payerName", "Cô Hai"],
  ["note", ""],
  ["guestId", ""],
];

describe("createGiftAction", () => {
  it("creates a manual entry from a typed amount", async () => {
    const admin = await liveWedding();
    expect(await createGiftAction(null, form(base))).toMatchObject({ ok: true });
    const [entry] = await listGiftEntries(admin);
    expect(entry).toMatchObject({ amount: 500000, currency: "VND", method: "cash", source: "manual", guestId: null });
  });

  it("links the picked guest", async () => {
    const admin = await liveWedding();
    const guest = await createGuest(admin, { displayName: "Lan", eventIds: [] });
    await createGiftAction(null, form([...base.filter(([k]) => k !== "guestId"), ["guestId", guest.id]]));
    const [entry] = await listGiftEntries(admin);
    expect(entry!.guestId).toBe(guest.id);
  });

  it("returns a field error for an unreadable amount and creates nothing", async () => {
    const admin = await liveWedding();
    const result = await createGiftAction(null, form([...base.filter(([k]) => k !== "amount"), ["amount", "abc"]]));
    expect(result).toMatchObject({ ok: false, fieldErrors: { amount: expect.any(String) } });
    expect(await listGiftEntries(admin)).toEqual([]);
  });

  it("a viewer cannot create", async () => {
    const admin = await liveWedding();
    state.ctx = await addMember(admin, "viewer");
    expect(await createGiftAction(null, form(base))).toMatchObject({ ok: false });
    expect(await listGiftEntries(admin)).toEqual([]);
  });
});

describe("updateGiftAction / deleteGiftAction", () => {
  it("updates an entry and keeps the guest it submits", async () => {
    const admin = await liveWedding();
    const guest = await createGuest(admin, { displayName: "Lan", eventIds: [] });
    const entry = await createGiftEntry(admin, { amount: 100000, method: "cash", guestId: guest.id });
    const done = await updateGiftAction(
      null,
      form([...base.filter(([k]) => k !== "guestId"), ["id", entry.id], ["guestId", guest.id], ["amount", "200.000"]]),
    );
    expect(done).toMatchObject({ ok: true });
    expect(await getGiftEntry(admin, entry.id)).toMatchObject({ amount: 200000, guestId: guest.id });
  });

  it("deletes a manual entry", async () => {
    const admin = await liveWedding();
    const entry = await createGiftEntry(admin, { amount: 100000, method: "cash" });
    expect(await deleteGiftAction(null, form([["id", entry.id]]))).toMatchObject({ ok: true });
    expect(await listGiftEntries(admin)).toEqual([]);
  });
});

const HEADER = "Ngày giao dịch,Số tiền ghi có,Nội dung,Tên người chuyển";

async function uploadStatement(ctx: TenantContext, text: string): Promise<string> {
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

/** The path a redirecting action sent the browser to, or null when it returned a state. */
async function redirectOf(run: () => Promise<unknown>): Promise<string | null> {
  try {
    await run();
    return null;
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("REDIRECT:")) return err.message.slice("REDIRECT:".length);
    throw err;
  }
}

async function withGuest() {
  const admin = await liveWedding();
  const [event] = await (await import("@app/module-wedding")).listEvents(admin);
  const guest = await createGuest(admin, { displayName: "Cô Lan", eventIds: [event!.id] });
  return { admin, event: event!, guest };
}

describe("commitStatementAction", () => {
  it("imports the file and goes to the review queue when rows need review", async () => {
    const { admin, guest } = await withGuest();
    const fileId = await uploadStatement(
      admin,
      `${HEADER}\n01/02/2027,500000,MUNGCUOI ${guest.inviteCode},A\n02/02/2027,300000,chuc mung,B\n`,
    );
    const to = await redirectOf(() => commitStatementAction(null, form([["fileId", fileId], ["side", "groom"]])));
    expect(to).toBe("/gifts/review");
    expect(await listGiftEntries(admin)).toHaveLength(2);
  });

  it("goes to the ledger when every row matched", async () => {
    const { admin, guest } = await withGuest();
    const fileId = await uploadStatement(admin, `${HEADER}\n01/02/2027,500000,MUNGCUOI ${guest.inviteCode},A\n`);
    expect(await redirectOf(() => commitStatementAction(null, form([["fileId", fileId], ["side", "both"]])))).toBe("/gifts");
  });

  it("reports an unreadable header and a second import of the same file", async () => {
    const { admin } = await withGuest();
    const bad = await uploadStatement(admin, "a,b\n1,2\n");
    expect(await commitStatementAction(null, form([["fileId", bad], ["side", "both"]]))).toMatchObject({
      ok: false,
      error: expect.stringContaining("tiêu đề"),
    });
    const fileId = await uploadStatement(admin, `${HEADER}\n01/02/2027,500000,chuc mung,B\n`);
    await redirectOf(() => commitStatementAction(null, form([["fileId", fileId], ["side", "both"]])));
    expect(await commitStatementAction(null, form([["fileId", fileId], ["side", "both"]]))).toMatchObject({
      ok: false,
      error: expect.stringContaining("đã được nhập"),
    });
  });

  it("a viewer cannot import", async () => {
    const { admin } = await withGuest();
    const fileId = await uploadStatement(admin, `${HEADER}\n01/02/2027,500000,chuc mung,B\n`);
    state.ctx = await addMember(admin, "viewer");
    expect(await commitStatementAction(null, form([["fileId", fileId], ["side", "both"]]))).toMatchObject({ ok: false });
    expect(await listGiftEntries(admin)).toEqual([]);
  });
});

describe("deleteBatchAction / resolveReviewAction", () => {
  async function imported() {
    const { admin, guest } = await withGuest();
    const fileId = await uploadStatement(admin, `${HEADER}\n01/02/2027,300000,chuc mung,B\n`);
    await redirectOf(() => commitStatementAction(null, form([["fileId", fileId], ["side", "both"]])));
    const [entry] = await listGiftEntries(admin);
    return { admin, guest, entry: entry! };
  }

  it("ignore changes the status; assign links the guest; reopen puts it back", async () => {
    const { admin, guest, entry } = await imported();
    expect(await resolveReviewAction(null, form([["id", entry.id], ["kind", "ignore"]]))).toMatchObject({ ok: true });
    expect((await getGiftEntry(admin, entry.id)).status).toBe("ignored");
    expect(await resolveReviewAction(null, form([["id", entry.id], ["kind", "reopen"]]))).toMatchObject({ ok: true });
    expect(
      await resolveReviewAction(null, form([["id", entry.id], ["kind", "assign"], ["guestId", guest.id]])),
    ).toMatchObject({ ok: true });
    expect(await getGiftEntry(admin, entry.id)).toMatchObject({ status: "confirmed", guestId: guest.id });
  });

  it("assign without a guest is a field error, and a settled entry cannot be ignored again", async () => {
    const { admin, entry } = await imported();
    expect(await resolveReviewAction(null, form([["id", entry.id], ["kind", "assign"]]))).toMatchObject({
      ok: false,
      fieldErrors: { guestId: expect.any(String) },
    });
    await resolveReviewAction(null, form([["id", entry.id], ["kind", "confirm"]]));
    expect(await resolveReviewAction(null, form([["id", entry.id], ["kind", "ignore"]]))).toMatchObject({ ok: false });
    expect((await getGiftEntry(admin, entry.id)).status).toBe("confirmed");
  });

  it("unknown rejects the suggested guest instead of crediting them", async () => {
    const { admin, guest } = await withGuest();
    const fileId = await uploadStatement(admin, `${HEADER}\n01/02/2027,300000,MUNGCUOI${guest.inviteCode}X,B\n`);
    await redirectOf(() => commitStatementAction(null, form([["fileId", fileId], ["side", "both"]])));
    const [entry] = await listGiftEntries(admin);
    expect(entry).toMatchObject({ status: "needs_review", guestId: guest.id });
    expect(await resolveReviewAction(null, form([["id", entry!.id], ["kind", "unknown"]]))).toMatchObject({ ok: true });
    expect(await getGiftEntry(admin, entry!.id)).toMatchObject({ status: "confirmed", guestId: null, matchedBy: null });
  });

  it("reopen restores a confirmed or ignored imported entry to the queue", async () => {
    const { admin, entry } = await imported();
    await resolveReviewAction(null, form([["id", entry.id], ["kind", "confirm"]]));
    expect(await resolveReviewAction(null, form([["id", entry.id], ["kind", "reopen"]]))).toMatchObject({ ok: true });
    expect((await getGiftEntry(admin, entry.id)).status).toBe("needs_review");
    await resolveReviewAction(null, form([["id", entry.id], ["kind", "ignore"]]));
    expect(await resolveReviewAction(null, form([["id", entry.id], ["kind", "reopen"]]))).toMatchObject({ ok: true });
    expect((await getGiftEntry(admin, entry.id)).status).toBe("needs_review");
  });

  it("undoing a batch removes its entries", async () => {
    const { admin, entry } = await imported();
    expect(await deleteBatchAction(null, form([["id", entry.importBatchId!]]))).toMatchObject({ ok: true });
    expect(await listGiftEntries(admin)).toEqual([]);
  });

  it("a viewer cannot resolve or undo", async () => {
    const { admin, entry } = await imported();
    state.ctx = await addMember(admin, "viewer");
    expect(await resolveReviewAction(null, form([["id", entry.id], ["kind", "ignore"]]))).toMatchObject({ ok: false });
    expect(await deleteBatchAction(null, form([["id", entry.importBatchId!]]))).toMatchObject({ ok: false });
    expect((await getGiftEntry(admin, entry.id)).status).toBe("needs_review");
  });
});

describe("reception actions", () => {
  it("finds a guest by a lowercase code and redirects to the guest card; unknown code is an error", async () => {
    const { guest, event } = await withGuest();
    const to = await redirectOf(() =>
      receptionLookupAction(null, form([["code", ` ${guest.inviteCode!.toLowerCase()} `], ["eventId", event.id]])),
    );
    expect(to).toBe(`/gifts/reception?event=${event.id}&guest=${guest.id}`);
    expect(await receptionLookupAction(null, form([["code", "XXXXX"], ["eventId", event.id]]))).toEqual({
      ok: false,
      error: "Không tìm thấy mã",
    });
  });

  it("checkInAction sets and clears attended_at", async () => {
    const { admin, guest, event } = await withGuest();
    const f = (attended: string) => form([["guestId", guest.id], ["eventId", event.id], ["attended", attended]]);
    expect(await checkInAction(null, f("true"))).toMatchObject({ ok: true });
    expect((await guestAttendance(admin, guest.id)).get(event.id)).toBeInstanceOf(Date);
    expect(await checkInAction(null, f("false"))).toMatchObject({ ok: true });
    expect((await guestAttendance(admin, guest.id)).get(event.id)).toBeNull();
  });

  it("receptionGiftAction records a cash envelope dated today for the guest", async () => {
    const { admin, guest } = await withGuest();
    expect(
      await receptionGiftAction(null, form([["guestId", guest.id], ["amount", "500.000"], ["currency", "VND"]])),
    ).toMatchObject({ ok: true, message: expect.stringContaining("500.000") });
    const [entry] = await listGiftEntries(admin, { guestId: guest.id });
    expect(entry).toMatchObject({ amount: 500000, method: "cash", source: "manual", status: "confirmed" });
    expect(entry!.receivedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(await receptionGiftAction(null, form([["guestId", guest.id], ["amount", "abc"]]))).toMatchObject({
      ok: false,
      fieldErrors: { amount: expect.any(String) },
    });
  });

  it("a viewer is denied lookup, check-in and envelope", async () => {
    const { admin, guest, event } = await withGuest();
    state.ctx = await addMember(admin, "viewer");
    expect(await receptionLookupAction(null, form([["code", guest.inviteCode!]]))).toMatchObject({ ok: false });
    expect(
      await checkInAction(null, form([["guestId", guest.id], ["eventId", event.id], ["attended", "true"]])),
    ).toMatchObject({ ok: false });
    expect(await receptionGiftAction(null, form([["guestId", guest.id], ["amount", "1000"]]))).toMatchObject({ ok: false });
    expect(await listGiftEntries(admin)).toEqual([]);
    expect((await guestAttendance(admin, guest.id)).get(event.id)).toBeNull();
  });
});

describe("without gifts.records", () => {
  const refused = { ok: false, error: "Tính năng này thuộc gói Pro." };
  const lacking = (ctx: TenantContext) => ({ ...ctx, entitlements: { has: async () => false } });

  /** A ledger recorded while the workspace had the feature, then the feature taken away. */
  async function lapsed() {
    const { admin, event, guest } = await withGuest();
    const manual = await createGiftEntry(admin, { amount: 100000, method: "cash" });
    const fileId = await uploadStatement(admin, `${HEADER}\n01/02/2027,300000,chuc mung,B\n`);
    await redirectOf(() => commitStatementAction(null, form([["fileId", fileId], ["side", "both"]])));
    const imported = (await listGiftEntries(admin)).find((e) => e.source === "import")!;
    const pendingFileId = await uploadStatement(admin, `${HEADER}\n02/02/2027,200000,chuc mung,C\n`);
    state.ctx = lacking(admin);
    return { admin, event, guest, manual, imported, pendingFileId };
  }
  type Lapsed = Awaited<ReturnType<typeof lapsed>>;

  const calls: Record<string, (l: Lapsed) => Promise<unknown>> = {
    createGiftAction: () => createGiftAction(null, form(base)),
    updateGiftAction: (l) => updateGiftAction(null, form([...base, ["id", l.manual.id]])),
    commitStatementAction: (l) => commitStatementAction(null, form([["fileId", l.pendingFileId], ["side", "both"]])),
    resolveReviewAction: (l) => resolveReviewAction(null, form([["id", l.imported.id], ["kind", "ignore"]])),
    receptionLookupAction: (l) => receptionLookupAction(null, form([["code", l.guest.inviteCode!], ["eventId", l.event.id]])),
    checkInAction: (l) =>
      checkInAction(null, form([["guestId", l.guest.id], ["eventId", l.event.id], ["attended", "true"]])),
    receptionGiftAction: (l) => receptionGiftAction(null, form([["guestId", l.guest.id], ["amount", "1000"]])),
  };

  it.each(Object.keys(calls))("%s answers with the Pro text and changes nothing", async (name) => {
    const l = await lapsed();
    const before = await listGiftEntries(l.admin);
    expect(await calls[name]!(l)).toEqual(refused);
    expect(await listGiftEntries(l.admin)).toEqual(before);
    expect((await guestAttendance(l.admin, l.guest.id)).get(l.event.id)).toBeNull();
  });

  it("answers a known and an unknown code alike, so the desk cannot be used to probe codes", async () => {
    const l = await lapsed();
    const known = await receptionLookupAction(null, form([["code", l.guest.inviteCode!]]));
    const unknown = await receptionLookupAction(null, form([["code", "XXXXX"]]));
    expect(known).toEqual(refused);
    expect(unknown).toEqual(known);
  });

  it("refuses a role that may not write for its role, not for the plan", async () => {
    const l = await lapsed();
    state.ctx = lacking(await addMember(l.admin, "viewer"));
    expect(await receptionLookupAction(null, form([["code", l.guest.inviteCode!]]))).toEqual({
      ok: false,
      error: "Bạn không có quyền thực hiện thao tác này.",
    });
  });

  it("still deletes an entry and undoes an import", async () => {
    const l = await lapsed();
    expect(await deleteGiftAction(null, form([["id", l.manual.id]]))).toMatchObject({ ok: true });
    expect(await deleteBatchAction(null, form([["id", l.imported.importBatchId!]]))).toMatchObject({ ok: true });
    expect(await listGiftEntries(l.admin)).toEqual([]);
  });
});
