import { randomUUID } from "node:crypto";
import { createDb, schema, type Db } from "@app/db";
import type { Entitlements } from "../entitlements.js";
import { CORE_ACTIONS } from "../module.js";
import type { DbOrTx, TenantContext } from "../tenancy/context.js";
import { createPolicy, type Policy } from "../tenancy/policy.js";
import { createTenant } from "../tenancy/tenants.js";

let handle: ReturnType<typeof createDb> | undefined;

// One small pool per test file (vitest isolates modules per file); close it in afterAll.
export function testDb(): Db {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL required for integration tests (start local postgres)");
  handle ??= createDb(url, { max: 4 });
  return handle.db;
}

export async function closeTestDb(): Promise<void> {
  const h = handle;
  handle = undefined;
  if (h) await h.sql.end({ timeout: 5 });
}

type TestAction = (typeof CORE_ACTIONS)[number] | "test.read";
const coreCells = (value: boolean) =>
  Object.fromEntries(CORE_ACTIONS.map((a) => [a, value])) as Record<
    (typeof CORE_ACTIONS)[number],
    boolean
  >;

export const TEST_POLICY: Policy<string, string> = createPolicy<
  "admin" | "member",
  TestAction
>({
  roles: ["admin", "member"],
  matrix: {
    admin: { ...coreCells(true), "test.read": true },
    member: { ...coreCells(false), "test.read": true },
  },
}) as Policy<string, string>;

/** TEST_POLICY, except `member` also holds staff.manage: proves admin stays reserved to admins. */
export const STAFF_MANAGER_POLICY: Policy<string, string> = createPolicy<
  "admin" | "member",
  TestAction
>({
  roles: ["admin", "member"],
  matrix: {
    admin: { ...coreCells(true), "test.read": true },
    member: { ...coreCells(false), "staff.manage": true, "test.read": true },
  },
}) as Policy<string, string>;

export async function makeUser(db: DbOrTx, name = "Test User"): Promise<{ id: string; email: string }> {
  const id = randomUUID();
  const email = `${id}@example.test`;
  await db.insert(schema.user).values({ id, name, email, emailVerified: false });
  return { id, email };
}

export function ctxAs(ctx: TenantContext, userId: string, role: string): TenantContext {
  return { ...ctx, userId, role };
}

/** Adds a fresh user to the tenant of `ctx` and returns a context acting as them. */
export async function addMember(ctx: TenantContext, role: string): Promise<TenantContext> {
  const u = await makeUser(ctx.db, `${role} user`);
  await ctx.db.insert(schema.memberships).values({ tenantId: ctx.tenantId, userId: u.id, role });
  return ctxAs(ctx, u.id, role);
}

/** Has every feature; a test of a refusal passes its own provider (`{ ...ctx, entitlements }`). */
export const TEST_ENTITLEMENTS: Entitlements = { has: async () => true };

export async function makeTenantCtx(
  db: Db,
  policy: Policy<string, string> = TEST_POLICY,
  role = "admin",
): Promise<TenantContext> {
  const slug = `t-${randomUUID()}`;
  const { id } = await createTenant(db, { name: `Tenant ${slug}`, slug });
  const u = await makeUser(db, `${role} user`);
  await db.insert(schema.memberships).values({ tenantId: id, userId: u.id, role });
  return { db, policy, entitlements: TEST_ENTITLEMENTS, tenantId: id, userId: u.id, role, timezone: "Asia/Ho_Chi_Minh" };
}
