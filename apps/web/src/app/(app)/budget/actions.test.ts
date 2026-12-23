import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ ctx: undefined as unknown, cookie: undefined as string | undefined }));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => (state.cookie === undefined ? undefined : { value: state.cookie }) }),
}));
vi.mock("@/lib/server", () => ({ db: {}, logger: { error: vi.fn(), warn: vi.fn() } }));
vi.mock("@/lib/admin-guard", () => ({ requirePlatformAdmin: vi.fn() }));
vi.mock("@/lib/context", () => ({ getContext: async () => state.ctx }));

import { policy } from "@app/app-config";
import type { TenantContext } from "@app/core";
import { closeTestDb, makeTenantCtx, testDb } from "@app/core/test";
import { createWedding } from "@app/module-wedding";
import { getBudget, upsertBudgetCategory } from "@app/module-wedding/budget";
import {
  deleteCategoryAction,
  deleteItemAction,
  saveCategoryAction,
  saveItemAction,
  seedCategoriesAction,
} from "./actions";

const db = testDb();
afterAll(closeTestDb);
beforeEach(() => {
  state.ctx = undefined;
  state.cookie = undefined;
});

async function weddingAdmin(): Promise<TenantContext> {
  const admin = await makeTenantCtx(db, policy, "admin");
  await createWedding(admin, { market: "vn", slug: `w-${randomUUID().slice(0, 8)}`, title: "Đám cưới" });
  state.ctx = admin;
  return admin;
}

const form = (entries: [string, string][]) => {
  const f = new FormData();
  for (const [k, v] of entries) f.append(k, v);
  return f;
};

const itemForm = (categoryId: string, over: Record<string, string> = {}) =>
  form(
    Object.entries({
      categoryId,
      title: "Tiệc",
      estimateAmount: "2.000.000",
      actualAmount: "",
      paidAmount: "",
      dueDate: "",
      payerSide: "both",
      ...over,
    }),
  );

describe("saveItemAction", () => {
  it("parses typed money, blank actual is null and blank paid is 0", async () => {
    const admin = await weddingAdmin();
    const cat = await upsertBudgetCategory(admin, { name: "Tiệc cưới" });
    expect(await saveItemAction(null, itemForm(cat.id))).toMatchObject({ ok: true });
    const [item] = (await getBudget(admin)).categories[0]!.items;
    expect(item).toMatchObject({ estimateAmount: 2000000, actualAmount: null, paidAmount: 0, title: "Tiệc" });
  });

  it("an unparseable amount is a localized field error and nothing is stored", async () => {
    const admin = await weddingAdmin();
    const cat = await upsertBudgetCategory(admin, { name: "Tiệc cưới" });
    const result = await saveItemAction(null, itemForm(cat.id, { estimateAmount: "abc" }));
    expect(result).toMatchObject({ ok: false, error: "Vui lòng kiểm tra lại các trường.", fieldErrors: { estimateAmount: "Giá trị không hợp lệ." } });
    expect((await getBudget(admin)).categories[0]!.items).toHaveLength(0);
  });

  it("a viewer is refused and nothing is stored", async () => {
    const admin = await weddingAdmin();
    const cat = await upsertBudgetCategory(admin, { name: "Tiệc cưới" });
    state.ctx = { ...admin, role: "viewer" };
    expect(await saveItemAction(null, itemForm(cat.id))).toEqual({
      ok: false,
      error: "Bạn không có quyền thực hiện thao tác này.",
    });
    expect((await getBudget(admin)).categories[0]!.items).toHaveLength(0);
  });
});

describe("categories", () => {
  it("saves, rejects a taken name, refuses to delete a non-empty one, then deletes an empty one", async () => {
    const admin = await weddingAdmin();
    expect(await saveCategoryAction(null, form([["name", "Tiệc cưới"]]))).toMatchObject({ ok: true });
    expect(await saveCategoryAction(null, form([["name", "Tiệc cưới"]]))).toMatchObject({
      ok: false,
      fieldErrors: { name: "Tên này đã được dùng." },
    });
    const [cat] = (await getBudget(admin)).categories;
    expect(await saveItemAction(null, itemForm(cat!.id))).toMatchObject({ ok: true });
    const refused = await deleteCategoryAction(null, form([["id", cat!.id]]));
    expect(refused).toMatchObject({ ok: false, fieldErrors: { category: "Hạng mục còn khoản chi, hãy xoá các khoản chi trước." } });
    expect(refused).toMatchObject({ error: "Hạng mục còn khoản chi, hãy xoá các khoản chi trước." });
    expect(refused && !refused.ok ? refused.error : "").not.toContain("kiểm tra lại");
    const item = (await getBudget(admin)).categories[0]!.items[0]!;
    expect(await deleteItemAction(null, form([["id", item.id]]))).toMatchObject({ ok: true });
    expect(await deleteCategoryAction(null, form([["id", cat!.id]]))).toMatchObject({ ok: true });
    expect((await getBudget(admin)).categories).toHaveLength(0);
  });

  it("seeds defaults once, then reports the budget is not empty", async () => {
    const admin = await weddingAdmin();
    expect(await seedCategoriesAction(null, form([]))).toMatchObject({ ok: true });
    expect((await getBudget(admin)).categories.length).toBeGreaterThan(0);
    expect(await seedCategoriesAction(null, form([]))).toMatchObject({ ok: false });
  });
});
