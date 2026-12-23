import { randomUUID } from "node:crypto";
import { MATRIX, ROLES } from "@app/app-config";
import type { TenantContext } from "@app/core";
import { makeTenantCtx } from "@app/core/test";
import { createGuest, createWedding } from "@app/module-wedding";
import { upsertBudgetCategory, upsertBudgetItem } from "@app/module-wedding/budget";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getSession: vi.fn() }));

vi.mock("server-only", () => ({}));
// No language cookie outside a request: headers follow the wedding's default locale.
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
// Real apiContext, policy, export registry and database; only the session lookup is faked.
vi.mock("@/lib/server", async () => {
  const { createDb } = await import("@app/db");
  const handle = createDb(process.env.DATABASE_URL!, { max: 2 });
  return {
    db: handle.db,
    sql: handle.sql,
    auth: { api: { getSession: mocks.getSession } },
    env: { DATA_DIR: "/tmp/unused" },
    logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
  };
});

import { db, sql } from "@/lib/server";
import { policy } from "@app/app-config";
import { GET } from "./route";

afterAll(async () => {
  await (sql as unknown as { end: (o: { timeout: number }) => Promise<void> }).end({ timeout: 5 });
});

const call = (id = "guests.all") =>
  GET(new Request(`http://localhost/api/exports/${id}?format=csv`), { params: Promise.resolve({ id }) });

beforeEach(() => mocks.getSession.mockReset());

// Guests are written as an admin of the tenant; `ctx` (any role) only reads them through the route.
async function withGuest(ctx: TenantContext, name: string): Promise<void> {
  const admin = { ...ctx, role: "admin" };
  await createWedding(admin, { market: "vn", slug: `w-${randomUUID().slice(0, 8)}`, title: "Đám cưới" });
  await createGuest(admin, { displayName: name, eventIds: [] });
}

describe("GET /api/exports/guests.all with the real policy", () => {
  it.each(ROLES)("%s: the status follows the guests.read cell, rows are tenant-scoped", async (role) => {
    const ctx = await makeTenantCtx(db, policy, role);
    const other = await makeTenantCtx(db, policy, "admin");
    await withGuest(ctx, "mine-name");
    await withGuest(other, "foreign-name");
    mocks.getSession.mockResolvedValue({
      session: { id: `s-${ctx.userId}`, activeTenantId: ctx.tenantId },
      user: { id: ctx.userId, banned: false },
    });

    const res = await call();
    if (MATRIX[role]["guests.read"] === false) {
      expect(res.status).toBe(403);
    } else {
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text).toContain("mine-name");
      expect(text).not.toContain("foreign-name");
    }
  });

  it("budget.all: a viewer gets 403 (money), an admin gets the CSV with its own rows only", async () => {
    const admin = await makeTenantCtx(db, policy, "admin");
    const other = await makeTenantCtx(db, policy, "admin");
    for (const [ctx, name] of [
      [admin, "mine-item"],
      [other, "foreign-item"],
    ] as const) {
      await createWedding(ctx, { market: "vn", slug: `w-${randomUUID().slice(0, 8)}`, title: "Đám cưới" });
      const cat = await upsertBudgetCategory(ctx, { name: "Tiệc" });
      await upsertBudgetItem(ctx, {
        categoryId: cat.id,
        title: name,
        estimateAmount: 100,
        actualAmount: null,
        paidAmount: 0,
        dueDate: null,
        payerSide: "both",
      });
    }
    const as = (ctx: TenantContext) =>
      mocks.getSession.mockResolvedValue({
        session: { id: `s-${ctx.userId}`, activeTenantId: ctx.tenantId },
        user: { id: ctx.userId, banned: false },
      });
    as(await makeTenantCtx(db, policy, "viewer"));
    expect((await call("budget.all")).status).toBe(403);

    as(admin);
    const res = await call("budget.all");
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain("mine-item");
    expect(text).not.toContain("foreign-item");
  });

  it("a role without a matrix row is 403, not rows", async () => {
    const ctx = await makeTenantCtx(db, policy, "ghost-role");
    mocks.getSession.mockResolvedValue({
      session: { id: `s-${ctx.userId}`, activeTenantId: ctx.tenantId },
      user: { id: ctx.userId, banned: false },
    });
    expect((await call()).status).toBe(403);
  });

  it("a banned user is 401 and no session is 401", async () => {
    const ctx = await makeTenantCtx(db, policy, "admin");
    mocks.getSession.mockResolvedValue({
      session: { id: "s", activeTenantId: ctx.tenantId },
      user: { id: ctx.userId, banned: true },
    });
    expect((await call()).status).toBe(401);
    mocks.getSession.mockResolvedValue(null);
    expect((await call()).status).toBe(401);
  });
});
