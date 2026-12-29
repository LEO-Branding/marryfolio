import { randomUUID } from "node:crypto";
import { and, eq, schema, sql, type Db } from "@app/db";
import { afterAll, describe, expect, it } from "vitest";
import { ForbiddenError } from "../errors.js";
import { hasFeature } from "../entitlements.js";
import { closeTestDb, makeTenantCtx, makeUser, TEST_ENTITLEMENTS, TEST_POLICY, testDb } from "../test/db.js";
import { listMyTenants, resolveContext, switchTenant } from "./context.js";
import { createTenant } from "./tenants.js";

const db = testDb();
afterAll(closeTestDb);

async function makeSession(db: Db, userId: string, activeTenantId: string | null) {
  const id = randomUUID();
  await db.insert(schema.session).values({
    id,
    userId,
    token: randomUUID(),
    expiresAt: sql`now() + interval '1 day'`,
    updatedAt: new Date(),
    activeTenantId,
  });
  return { id, userId, activeTenantId };
}

async function storedActive(sessionId: string) {
  const [row] = await db
    .select({ a: schema.session.activeTenantId })
    .from(schema.session)
    .where(eq(schema.session.id, sessionId));
  return row?.a;
}

// Tenant `a` holds the user's oldest membership; `b` is added afterwards.
async function userInTwoTenants(roleB = "member") {
  const a = await makeTenantCtx(db, TEST_POLICY, "admin");
  const b = await makeTenantCtx(db, TEST_POLICY, "admin");
  await db.insert(schema.memberships).values({ tenantId: b.tenantId, userId: a.userId, role: roleB });
  return { userId: a.userId, a: a.tenantId, b: b.tenantId };
}

const disable = (tenantId: string, userId: string) =>
  db
    .update(schema.memberships)
    .set({ disabledAt: sql`now()` })
    .where(and(eq(schema.memberships.tenantId, tenantId), eq(schema.memberships.userId, userId)));

describe("resolveContext", () => {
  it("carries the entitlement provider it is given, and denies every feature when given none", async () => {
    const u = await userInTwoTenants();
    const bare = await resolveContext(db, TEST_POLICY, await makeSession(db, u.userId, u.a));
    expect(await hasFeature(bare, "test.feature")).toBe(false);
    const session = await makeSession(db, u.userId, u.a);
    const ctx = await resolveContext(db, TEST_POLICY, session, TEST_ENTITLEMENTS);
    expect(ctx.entitlements).toBe(TEST_ENTITLEMENTS);
    expect(await hasFeature(ctx, "test.feature")).toBe(true);
    const switched = await switchTenant(db, TEST_POLICY, session, u.b, TEST_ENTITLEMENTS);
    expect(switched.entitlements).toBe(TEST_ENTITLEMENTS);
  });

  it("uses activeTenantId when its membership is active", async () => {
    const u = await userInTwoTenants();
    const session = await makeSession(db, u.userId, u.b);
    const ctx = await resolveContext(db, TEST_POLICY, session);
    expect(ctx).toMatchObject({ tenantId: u.b, userId: u.userId, role: "member" });
    expect(ctx.policy).toBe(TEST_POLICY);
    expect(await storedActive(session.id)).toBe(u.b);
  });

  it("resolveContext falls back when the active membership is disabled", async () => {
    const u = await userInTwoTenants();
    const session = await makeSession(db, u.userId, u.b);
    await disable(u.b, u.userId);
    const ctx = await resolveContext(db, TEST_POLICY, session);
    expect(ctx.tenantId).toBe(u.a);
    expect(await storedActive(session.id)).toBe(u.a);
  });

  it("falls back when the active tenant no longer exists", async () => {
    const u = await userInTwoTenants();
    const session = await makeSession(db, u.userId, randomUUID());
    const ctx = await resolveContext(db, TEST_POLICY, session);
    expect(ctx.tenantId).toBe(u.a);
    expect(await storedActive(session.id)).toBe(u.a);
  });

  it("falls back to the oldest active membership when activeTenantId is null", async () => {
    const u = await userInTwoTenants();
    const session = await makeSession(db, u.userId, null);
    const ctx = await resolveContext(db, TEST_POLICY, session);
    expect(ctx).toMatchObject({ tenantId: u.a, role: "admin" });
    expect(await storedActive(session.id)).toBe(u.a);

    // The oldest membership is disabled: the next oldest wins.
    const session2 = await makeSession(db, u.userId, null);
    await disable(u.a, u.userId);
    expect((await resolveContext(db, TEST_POLICY, session2)).tenantId).toBe(u.b);
  });

  it("no active membership throws ForbiddenError(no_membership)", async () => {
    const nobody = await makeUser(db);
    const err = await resolveContext(db, TEST_POLICY, await makeSession(db, nobody.id, null)).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ForbiddenError);
    expect((err as ForbiddenError).code).toBe("no_membership");

    const only = await makeTenantCtx(db);
    await disable(only.tenantId, only.userId);
    await expect(
      resolveContext(db, TEST_POLICY, await makeSession(db, only.userId, only.tenantId)),
    ).rejects.toMatchObject({ code: "no_membership" });
  });

  it("unknown role in the membership throws ForbiddenError(unknown_role)", async () => {
    const u = await userInTwoTenants("ghost");
    const session = await makeSession(db, u.userId, u.b);
    await expect(resolveContext(db, TEST_POLICY, session)).rejects.toMatchObject({
      code: "unknown_role",
    });
    // No silent fallback to the other tenant, and nothing written back.
    expect(await storedActive(session.id)).toBe(u.b);
  });

  it("timezone comes from the tenant row", async () => {
    const { id } = await createTenant(db, {
      name: "Tz",
      slug: `tz-${randomUUID()}`,
      timezone: "UTC",
    });
    const u = await makeUser(db);
    await db.insert(schema.memberships).values({ tenantId: id, userId: u.id, role: "admin" });
    const ctx = await resolveContext(db, TEST_POLICY, await makeSession(db, u.id, id));
    expect(ctx.timezone).toBe("UTC");
  });
});

describe("switchTenant", () => {
  it("switches to a tenant with an active membership and writes it to the session", async () => {
    const u = await userInTwoTenants();
    const session = await makeSession(db, u.userId, u.a);
    const ctx = await switchTenant(db, TEST_POLICY, session, u.b);
    expect(ctx).toMatchObject({ tenantId: u.b, role: "member" });
    expect(await storedActive(session.id)).toBe(u.b);
  });

  it("switchTenant to a tenant without membership throws ForbiddenError(no_membership)", async () => {
    const u = await userInTwoTenants();
    const other = await makeTenantCtx(db);
    const session = await makeSession(db, u.userId, u.a);
    await expect(switchTenant(db, TEST_POLICY, session, other.tenantId)).rejects.toMatchObject({
      code: "no_membership",
    });
    await disable(u.b, u.userId);
    await expect(switchTenant(db, TEST_POLICY, session, u.b)).rejects.toMatchObject({
      code: "no_membership",
    });
    expect(await storedActive(session.id)).toBe(u.a);
  });
});

describe("listMyTenants", () => {
  it("lists active memberships only", async () => {
    const u = await userInTwoTenants();
    expect((await listMyTenants(db, u.userId)).map((t) => t.tenantId)).toEqual([u.a, u.b]);
    await disable(u.a, u.userId);
    const left = await listMyTenants(db, u.userId);
    expect(left.map((t) => t.tenantId)).toEqual([u.b]);
    expect(left[0]?.name).toMatch(/^Tenant /);
  });
});

const suspend = (tenantId: string, at: Date | null = new Date()) =>
  db.update(schema.tenants).set({ suspendedAt: at }).where(eq(schema.tenants.id, tenantId));

describe("suspended workspace", () => {
  it("leaves a member of only that workspace without a membership until it is lifted", async () => {
    const a = await makeTenantCtx(db, TEST_POLICY, "admin");
    const session = await makeSession(db, a.userId, a.tenantId);
    await suspend(a.tenantId);
    await expect(resolveContext(db, TEST_POLICY, session)).rejects.toMatchObject({ code: "no_membership" });
    await suspend(a.tenantId, null);
    expect((await resolveContext(db, TEST_POLICY, session)).tenantId).toBe(a.tenantId);
  });

  it("moves a session that was on it to the next workspace, and drops it from the list and the switcher", async () => {
    const u = await userInTwoTenants();
    const session = await makeSession(db, u.userId, u.a);
    await suspend(u.a);
    expect((await resolveContext(db, TEST_POLICY, session)).tenantId).toBe(u.b);
    expect(await storedActive(session.id)).toBe(u.b);
    expect((await listMyTenants(db, u.userId)).map((t) => t.tenantId)).toEqual([u.b]);
    await expect(switchTenant(db, TEST_POLICY, session, u.a)).rejects.toMatchObject({ code: "no_membership" });
    expect(await storedActive(session.id)).toBe(u.b);
    await suspend(u.a, null);
    expect((await listMyTenants(db, u.userId)).map((t) => t.tenantId)).toEqual([u.a, u.b]);
  });
});

describe("TenantContext.db", () => {
  it("a context with db = tx sees uncommitted rows of that tx", async () => {
    const ctx = await makeTenantCtx(db);
    const marker = `Tenant ${randomUUID()}`;
    await db
      .transaction(async (tx) => {
        const txCtx = { ...ctx, db: tx };
        await txCtx.db.update(schema.tenants).set({ name: marker }).where(eq(schema.tenants.id, ctx.tenantId));
        const [inTx] = await txCtx.db
          .select({ name: schema.tenants.name })
          .from(schema.tenants)
          .where(eq(schema.tenants.id, ctx.tenantId));
        expect(inTx?.name).toBe(marker);
        const [outside] = await db
          .select({ name: schema.tenants.name })
          .from(schema.tenants)
          .where(eq(schema.tenants.id, ctx.tenantId));
        expect(outside?.name).not.toBe(marker);
        throw new Error("rollback");
      })
      .catch((e: Error) => {
        if (e.message !== "rollback") throw e;
      });
  });
});
