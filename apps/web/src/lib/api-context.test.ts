import { and, eq, schema } from "@app/db";
import { makeTenantCtx } from "@app/core/test";
import { entitlements, policy } from "@app/app-config";
import { UnauthorizedError } from "@app/auth";
import { ForbiddenError } from "@app/core";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { apiErrorResponse } from "./api-auth";

const mocks = vi.hoisted(() => ({ getSession: vi.fn() }));

vi.mock("server-only", () => ({}));
// Only the session lookup is faked: resolveContext, the policy and the database are real.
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

import { db, sql as handleSql } from "@/lib/server";
import { apiContext } from "./api-context";

afterAll(async () => {
  await (handleSql as unknown as { end: (o: { timeout: number }) => Promise<void> }).end({ timeout: 5 });
});

const req = () => new Request("http://localhost/api/anything");
const sessionFor = (userId: string, tenantId: string | null, banned = false) => ({
  session: { id: `s-${userId}`, activeTenantId: tenantId },
  user: { id: userId, banned },
});
const statusOf = async (p: Promise<unknown>) => {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  return err === null ? "ok" : (apiErrorResponse(err)?.status ?? err);
};

beforeEach(() => mocks.getSession.mockReset());

describe("apiContext (real resolveContext + database)", () => {
  it("the context carries the edition's entitlement provider", async () => {
    const ctx = await makeTenantCtx(db, policy, "admin");
    mocks.getSession.mockResolvedValue(sessionFor(ctx.userId, ctx.tenantId));
    expect((await apiContext(req())).entitlements).toBe(entitlements);
  });

  it("no session is 401", async () => {
    mocks.getSession.mockResolvedValue(null);
    await expect(apiContext(req())).rejects.toBeInstanceOf(UnauthorizedError);
    expect(await statusOf(apiContext(req()))).toBe(401);
  });

  it("a banned user holding a live session is 401, even with an active membership", async () => {
    const ctx = await makeTenantCtx(db, policy, "admin");
    mocks.getSession.mockResolvedValue(sessionFor(ctx.userId, ctx.tenantId, true));
    expect(await statusOf(apiContext(req()))).toBe(401);
  });

  it("a disabled membership is 403", async () => {
    const ctx = await makeTenantCtx(db, policy, "member");
    await db
      .update(schema.memberships)
      .set({ disabledAt: new Date() })
      .where(and(eq(schema.memberships.tenantId, ctx.tenantId), eq(schema.memberships.userId, ctx.userId)));
    mocks.getSession.mockResolvedValue(sessionFor(ctx.userId, ctx.tenantId));
    const err = await apiContext(req()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ForbiddenError);
    expect((err as ForbiddenError).code).toBe("no_membership");
    expect(await statusOf(apiContext(req()))).toBe(403);
  });

  it("a role the app no longer defines is 403", async () => {
    const ctx = await makeTenantCtx(db, policy, "ghost-role");
    mocks.getSession.mockResolvedValue(sessionFor(ctx.userId, ctx.tenantId));
    const err = await apiContext(req()).catch((e: unknown) => e);
    expect((err as ForbiddenError).code).toBe("unknown_role");
    expect(await statusOf(apiContext(req()))).toBe(403);
  });

  it("a healthy member resolves to their tenant and role", async () => {
    const ctx = await makeTenantCtx(db, policy, "member");
    mocks.getSession.mockResolvedValue(sessionFor(ctx.userId, ctx.tenantId));
    const got = await apiContext(req());
    expect(got).toMatchObject({ tenantId: ctx.tenantId, userId: ctx.userId, role: "member" });
  });
});
