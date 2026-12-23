import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ ctx: undefined as unknown }));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/server", () => ({ db: {}, logger: { error: vi.fn() } }));
vi.mock("@/lib/admin-guard", () => ({ requirePlatformAdmin: vi.fn() }));
vi.mock("@/lib/context", () => ({ getContext: async () => state.ctx }));
vi.mock("@/lib/app-locale", () => ({ appLocale: async () => "vi" }));

import { filePurposeById, importById, policy } from "@app/app-config";
import type { TenantContext } from "@app/core";
import { previewImport, type ImportDeps } from "@app/core/import";
import { LocalDiskStorage, storeUpload, type FileDeps } from "@app/core/files";
import { addMember, closeTestDb, makeTenantCtx, testDb } from "@app/core/test";
import { createWedding, listGuests } from "@app/module-wedding";

let root: string;
let deps: ImportDeps;
vi.mock("@/lib/import-deps", () => ({
  get importDeps() {
    return deps;
  },
}));

import { commitImportAction } from "./actions";

const db = testDb();

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "web-import-"));
  const fileDeps: FileDeps = { storage: new LocalDiskStorage(root), purposeById: filePurposeById };
  deps = { ...fileDeps, importById };
});
afterAll(async () => {
  await closeTestDb();
  await rm(root, { recursive: true, force: true });
});
beforeEach(() => {
  state.ctx = undefined;
});

const CSV = "họ tên,xưng hô,nhà,nhóm,số người,ngôn ngữ\nMột,anh,nhà trai,Bạn,2,\nHai,,,,1,ja\n";

async function weddingAdmin(): Promise<TenantContext> {
  const admin = await makeTenantCtx(db, policy, "admin");
  await createWedding(admin, { market: "vn", slug: `w-${randomUUID().slice(0, 8)}`, title: "Đám cưới" });
  return admin;
}

async function upload(ctx: TenantContext, text = CSV): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const { fileId } = await storeUpload(
    ctx,
    deps,
    "core.import",
    {
      body: new ReadableStream({
        start(c) {
          c.enqueue(bytes);
          c.close();
        },
      }),
      originalName: "khach-moi.csv",
      declaredMime: "text/csv",
    },
    { writeActionOverride: "guests.write" },
  );
  return fileId;
}

const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};

describe("guests.create import through the page", () => {
  it("preview returns counts for a valid csv", async () => {
    const admin = await weddingAdmin();
    const fileId = await upload(admin);
    expect(await previewImport(admin, deps, "guests.create", fileId)).toEqual({ total: 2, valid: 2, errors: [] });
  });

  it("preview reports the bad rows of an invalid csv", async () => {
    const admin = await weddingAdmin();
    const fileId = await upload(admin, "name,honorific,side,group,party,locale\nok,,,,,\n,anh,,,,\n");
    const out = await previewImport(admin, deps, "guests.create", fileId);
    expect(out.total).toBe(2);
    expect(out.valid).toBe(1);
    expect(out.errors).toEqual([{ row: 3, issues: ["required"] }]);
  });

  it("commit action creates the guests for a member", async () => {
    const admin = await weddingAdmin();
    const member = await addMember(admin, "member");
    state.ctx = member;
    const fileId = await upload(member);
    const result = await commitImportAction(null, form({ importId: "guests.create", fileId }));
    expect(result).toEqual({ ok: true, message: "Đã nhập xong: 2 dòng mới, 0 dòng cập nhật." });
    const guests = await listGuests(admin);
    expect(guests.map((g) => [g.displayName, g.side, g.partyCap, g.locale]).sort()).toEqual([
      ["Hai", "both", 1, "ja"],
      ["Một", "groom", 2, null],
    ]);
    // The consumed file cannot be committed twice.
    const again = await commitImportAction(null, form({ importId: "guests.create", fileId }));
    expect(again).toMatchObject({ ok: false });
    expect(await listGuests(admin)).toHaveLength(2);
  });

  it("a viewer (no guests.write) is rejected and nothing is created", async () => {
    const admin = await weddingAdmin();
    const fileId = await upload(admin);
    state.ctx = { ...admin, role: "viewer" };
    const result = await commitImportAction(null, form({ importId: "guests.create", fileId }));
    expect(result).toEqual({ ok: false, error: "Bạn không có quyền thực hiện thao tác này." });
    expect(await listGuests(admin)).toEqual([]);
  });

  it("an unknown import id is not found", async () => {
    const admin = await weddingAdmin();
    state.ctx = admin;
    const result = await commitImportAction(
      null,
      form({ importId: "nope.nothing", fileId: "6f1c2a3e-1b2c-4d5e-8f90-a1b2c3d4e5f6" }),
    );
    expect(result).toMatchObject({ ok: false });
  });
});
