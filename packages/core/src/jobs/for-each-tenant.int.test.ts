import { afterAll, describe, expect, it, vi } from "vitest";
import { errorText } from "../safe-err.js";
import { closeTestDb, makeTenantCtx, testDb } from "../test/db.js";
import { forEachTenant } from "./for-each-tenant.js";

const db = testDb();
afterAll(closeTestDb);

describe("forEachTenant", () => {
  it("forEachTenant isolates a throwing tenant", async () => {
    const a = await makeTenantCtx(db);
    const b = await makeTenantCtx(db);
    const seen: string[] = [];
    const boom = new Error("secret sql detail");
    const res = await forEachTenant(
      db,
      async (t) => {
        seen.push(t.id);
        if (t.id === a.tenantId) throw boom;
      },
      { tenantIds: [a.tenantId, b.tenantId] },
    );
    expect(seen.sort()).toEqual([a.tenantId, b.tenantId].sort());
    expect(res.ok).toBe(1);
    expect(res.failed).toEqual([{ tenantId: a.tenantId, error: errorText(boom) }]);
  });

  it("logs the per-tenant error with message and stack through the logger", async () => {
    const a = await makeTenantCtx(db);
    const error = vi.fn();
    const boom = new Error("relation x does not exist");
    await forEachTenant(
      db,
      async () => {
        throw boom;
      },
      { tenantIds: [a.tenantId], log: { error } },
    );
    expect(error).toHaveBeenCalledTimes(1);
    const [obj, msg] = error.mock.calls[0] ?? [];
    expect(obj).toMatchObject({
      tenantId: a.tenantId,
      err: { message: "relation x does not exist", stack: expect.any(String) },
    });
    expect(msg).toBe("tenant job step failed");
  });

  it("passes slug and timezone, and an empty tenantIds list runs nothing", async () => {
    const a = await makeTenantCtx(db);
    const got: { id: string; slug: string; timezone: string }[] = [];
    await forEachTenant(db, async (t) => void got.push(t), { tenantIds: [a.tenantId] });
    expect(got).toHaveLength(1);
    expect(got[0]?.timezone).toBe("Asia/Ho_Chi_Minh");
    expect(got[0]?.slug).toMatch(/^t-/);
    expect(await forEachTenant(db, async () => {}, { tenantIds: [] })).toEqual({
      ok: 0,
      failed: [],
    });
  });
});
