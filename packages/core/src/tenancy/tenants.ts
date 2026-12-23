import { and, asc, eq, isNull, schema, sql } from "@app/db";
import { actorOf, audit } from "../audit.js";
import { ForbiddenError, InvalidStateError, NotFoundError, ValidationError } from "../errors.js";
import { assertCan, type DbOrTx, type TenantContext } from "./context.js";
import { expireInvitesCreatedBy } from "./invites.js";

export async function createTenant(
  db: DbOrTx,
  input: { name: string; slug: string; timezone?: string },
): Promise<{ id: string }> {
  const [row] = await db
    .insert(schema.tenants)
    .values({
      name: input.name,
      slug: input.slug,
      ...(input.timezone ? { timezone: input.timezone } : {}),
    })
    .returning({ id: schema.tenants.id });
  if (!row) throw new Error("tenant insert returned no row");
  return row;
}

export async function getTenant(ctx: TenantContext) {
  const [row] = await ctx.db
    .select({
      id: schema.tenants.id,
      name: schema.tenants.name,
      slug: schema.tenants.slug,
      timezone: schema.tenants.timezone,
    })
    .from(schema.tenants)
    .where(eq(schema.tenants.id, ctx.tenantId));
  if (!row) throw new NotFoundError("tenant");
  return row;
}

// Constructing the formatter is the check: Intl.supportedValuesOf("timeZone") lists Asia/Saigon but
// not Asia/Ho_Chi_Minh or UTC on Node 22, so it would reject valid zones.
export function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export async function updateTenantProfile(
  ctx: TenantContext,
  input: { name: string; timezone: string },
): Promise<void> {
  assertCan(ctx, "settings.manage");
  if (!isValidTimezone(input.timezone)) {
    throw new ValidationError([{ path: "timezone", message: "invalid_timezone" }]);
  }
  await ctx.db.transaction(async (tx) => {
    await tx
      .update(schema.tenants)
      .set({ name: input.name, timezone: input.timezone })
      .where(eq(schema.tenants.id, ctx.tenantId));
    await audit(tx, actorOf(ctx), {
      action: "tenant.profile",
      targetType: "tenant",
      targetId: ctx.tenantId,
      summary: { name: input.name, timezone: input.timezone },
    });
  });
}

// Any role may list: later screens need member names (assignee pickers, etc.). Disabled members are
// included so the members screen can show them.
export async function listMembers(ctx: TenantContext) {
  return ctx.db
    .select({
      membershipId: schema.memberships.id,
      userId: schema.memberships.userId,
      name: schema.user.name,
      email: schema.user.email,
      role: schema.memberships.role,
      disabledAt: schema.memberships.disabledAt,
    })
    .from(schema.memberships)
    .innerJoin(schema.user, eq(schema.user.id, schema.memberships.userId))
    .where(eq(schema.memberships.tenantId, ctx.tenantId))
    .orderBy(asc(schema.memberships.createdAt), asc(schema.memberships.id));
}

export async function changeRole(
  ctx: TenantContext,
  input: { membershipId: string; role: string },
): Promise<void> {
  assertCan(ctx, "staff.manage");
  if (!ctx.policy.isRole(input.role)) throw new InvalidStateError("role_not_allowed");
  await ctx.db.transaction(async (tx) => {
    const members = await lockActiveMemberships(tx, ctx.tenantId);
    const target = members.find((m) => m.id === input.membershipId);
    if (!target) throw new NotFoundError("member");
    // admin is the base-reserved role (spec D3): only an admin may grant or remove it.
    if ((input.role === "admin" || target.role === "admin") && ctx.role !== "admin") {
      throw new ForbiddenError();
    }
    if (target.role === "admin" && input.role !== "admin" && countAdmins(members) <= 1) {
      throw new InvalidStateError("last_admin");
    }
    await tx
      .update(schema.memberships)
      .set({ role: input.role })
      .where(
        and(eq(schema.memberships.id, target.id), eq(schema.memberships.tenantId, ctx.tenantId)),
      );
    await audit(tx, actorOf(ctx), {
      action: "member.role",
      targetType: "membership",
      targetId: target.id,
      summary: { userId: target.userId, from: target.role, to: input.role },
    });
    // An admin invite minted before the demotion would otherwise let them return as admin.
    if (target.role === "admin" && input.role !== "admin") {
      await expireInvitesCreatedBy(tx, target.userId, { tenantId: ctx.tenantId });
    }
  });
}

export async function setMemberDisabled(
  ctx: TenantContext,
  input: { membershipId: string; disabled: boolean },
): Promise<void> {
  assertCan(ctx, "staff.manage");
  await ctx.db.transaction(async (tx) => {
    // Same lock as changeRole, taken first: a concurrent disable and demotion serialize on it.
    const active = await lockActiveMemberships(tx, ctx.tenantId);
    const target = input.disabled
      ? active.find((m) => m.id === input.membershipId)
      : await findDisabledMembership(tx, ctx.tenantId, input.membershipId);
    if (!target) throw new NotFoundError("member");
    if (target.userId === ctx.userId) throw new InvalidStateError("cannot_disable_self");
    // admin is the base-reserved role (spec D3): only an admin may lock or unlock one.
    if (target.role === "admin" && ctx.role !== "admin") throw new ForbiddenError();

    if (input.disabled) {
      if (target.role === "admin" && countAdmins(active) <= 1) {
        throw new InvalidStateError("last_admin");
      }
      await tx
        .update(schema.memberships)
        .set({ disabledAt: sql`now()`, disabledBy: ctx.userId })
        .where(eq(schema.memberships.id, target.id));
      // Disabling cuts the user off everywhere on the next request; history stays in audit.
      await tx.delete(schema.session).where(eq(schema.session.userId, target.userId));
      // Expire (not delete) their open invites: a locked admin must not rejoin through a link they
      // created, and the rows stay for history.
      await tx
        .update(schema.invites)
        .set({ expiresAt: sql`now()` })
        .where(
          and(
            eq(schema.invites.tenantId, ctx.tenantId),
            eq(schema.invites.createdBy, target.userId),
            isNull(schema.invites.usedAt),
            sql`${schema.invites.expiresAt} > now()`,
          ),
        );
    } else {
      await tx
        .update(schema.memberships)
        .set({ disabledAt: null, disabledBy: null })
        .where(eq(schema.memberships.id, target.id));
    }
    await audit(tx, actorOf(ctx), {
      action: input.disabled ? "member.disable" : "member.enable",
      targetType: "membership",
      targetId: target.id,
      summary: { userId: target.userId, role: target.role },
    });
  });
}

async function findDisabledMembership(tx: DbOrTx, tenantId: string, id: string) {
  const [row] = await tx
    .select({
      id: schema.memberships.id,
      userId: schema.memberships.userId,
      role: schema.memberships.role,
    })
    .from(schema.memberships)
    .where(
      and(
        eq(schema.memberships.id, id),
        eq(schema.memberships.tenantId, tenantId),
        sql`${schema.memberships.disabledAt} is not null`,
      ),
    )
    .for("update");
  return row;
}

// Every operation that can remove an admin takes this exact lock (all active memberships of the
// tenant, ordered by id), so concurrent demotions serialize on the last-admin check and cannot deadlock.
async function lockActiveMemberships(tx: DbOrTx, tenantId: string) {
  return tx
    .select({
      id: schema.memberships.id,
      userId: schema.memberships.userId,
      role: schema.memberships.role,
    })
    .from(schema.memberships)
    .where(and(eq(schema.memberships.tenantId, tenantId), isNull(schema.memberships.disabledAt)))
    .orderBy(asc(schema.memberships.id))
    .for("update");
}

const countAdmins = (members: { role: string }[]) =>
  members.filter((m) => m.role === "admin").length;

export async function isMember(db: DbOrTx, tenantId: string, userId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: schema.memberships.id })
    .from(schema.memberships)
    .where(
      and(
        eq(schema.memberships.tenantId, tenantId),
        eq(schema.memberships.userId, userId),
        isNull(schema.memberships.disabledAt),
      ),
    )
    .limit(1);
  return row !== undefined;
}
