import { and, asc, eq, isNull, schema, type Db } from "@app/db";
import { DENY_ALL_ENTITLEMENTS, type Entitlements } from "../entitlements.js";
import { ForbiddenError } from "../errors.js";
import type { Policy } from "./policy.js";

// Either the pool-level db or the handle passed to a db.transaction callback.
export type DbOrTx = Db | Parameters<Parameters<Db["transaction"]>[0]>[0];

export interface TenantContext {
  db: DbOrTx;
  policy: Policy<string, string>;
  entitlements: Entitlements;
  tenantId: string;
  userId: string;
  role: string;
  timezone: string;
}

export interface SessionRef {
  id: string;
  userId: string;
  activeTenantId: string | null;
}

type Chosen = { tenantId: string; role: string; timezone: string };

function toContext(
  db: Db,
  policy: Policy<string, string>,
  userId: string,
  m: Chosen,
  entitlements: Entitlements,
): TenantContext {
  // Fail closed: a role a vertical removed must not resolve to a context at all.
  if (!policy.isRole(m.role)) throw new ForbiddenError("unknown_role");
  return { db, policy, entitlements, tenantId: m.tenantId, userId, role: m.role, timezone: m.timezone };
}

async function writeActiveTenant(db: Db, sessionId: string, tenantId: string): Promise<void> {
  await db
    .update(schema.session)
    .set({ activeTenantId: tenantId })
    .where(eq(schema.session.id, sessionId));
}

/**
 * The session's active tenant counts only while the user still has a non-disabled membership in it and
 * the tenant is not suspended (the join on tenants also drops a tenant that no longer exists). Otherwise the oldest such
 * membership wins and is written back, so a stale value never keeps access.
 */
export async function resolveContext(
  db: Db,
  policy: Policy<string, string>,
  session: SessionRef,
  entitlements: Entitlements = DENY_ALL_ENTITLEMENTS,
): Promise<TenantContext> {
  const m = schema.memberships;
  const rows = await db
    .select({ tenantId: m.tenantId, role: m.role, timezone: schema.tenants.timezone })
    .from(m)
    .innerJoin(schema.tenants, eq(schema.tenants.id, m.tenantId))
    .where(and(eq(m.userId, session.userId), isNull(m.disabledAt), isNull(schema.tenants.suspendedAt)))
    .orderBy(asc(m.createdAt), asc(m.id));
  const chosen = rows.find((r) => r.tenantId === session.activeTenantId) ?? rows[0];
  if (!chosen) throw new ForbiddenError("no_membership");
  const ctx = toContext(db, policy, session.userId, chosen, entitlements);
  if (chosen.tenantId !== session.activeTenantId) {
    await writeActiveTenant(db, session.id, chosen.tenantId);
  }
  return ctx;
}

export async function listMyTenants(
  db: Db,
  userId: string,
): Promise<{ tenantId: string; name: string }[]> {
  const m = schema.memberships;
  return db
    .select({ tenantId: m.tenantId, name: schema.tenants.name })
    .from(m)
    .innerJoin(schema.tenants, eq(schema.tenants.id, m.tenantId))
    .where(and(eq(m.userId, userId), isNull(m.disabledAt), isNull(schema.tenants.suspendedAt)))
    .orderBy(asc(m.createdAt), asc(m.id));
}

export async function switchTenant(
  db: Db,
  policy: Policy<string, string>,
  session: SessionRef,
  tenantId: string,
  entitlements: Entitlements = DENY_ALL_ENTITLEMENTS,
): Promise<TenantContext> {
  const m = schema.memberships;
  const [row] = await db
    .select({ tenantId: m.tenantId, role: m.role, timezone: schema.tenants.timezone })
    .from(m)
    .innerJoin(schema.tenants, eq(schema.tenants.id, m.tenantId))
    .where(
      and(
        eq(m.userId, session.userId),
        eq(m.tenantId, tenantId),
        isNull(m.disabledAt),
        isNull(schema.tenants.suspendedAt),
      ),
    );
  if (!row) throw new ForbiddenError("no_membership");
  const ctx = toContext(db, policy, session.userId, row, entitlements);
  await writeActiveTenant(db, session.id, tenantId);
  return ctx;
}

/**
 * Points a session that sign-in just created at `tenantId`. `token` is the session token from
 * better-auth's sign-in response, never client input; a token that is not this user's session is
 * rejected like a missing membership.
 */
export async function switchTenantForNewSession(
  db: Db,
  policy: Policy<string, string>,
  input: { token: string; userId: string },
  tenantId: string,
  entitlements: Entitlements = DENY_ALL_ENTITLEMENTS,
): Promise<TenantContext> {
  const [row] = await db
    .select({ id: schema.session.id })
    .from(schema.session)
    .where(and(eq(schema.session.token, input.token), eq(schema.session.userId, input.userId)));
  if (!row) throw new ForbiddenError("no_membership");
  return switchTenant(db, policy, { id: row.id, userId: input.userId, activeTenantId: null }, tenantId, entitlements);
}

export function assertCan(
  ctx: TenantContext,
  action: string,
  opts?: { ownsRecord?: boolean },
): void {
  ctx.policy.assertCan(ctx.role, action, opts);
}
