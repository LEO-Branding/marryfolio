import { and, asc, desc, eq, inArray, isNull, schema, sql, type Db } from "@app/db";
import type { Locale } from "@app/shared/locale";
import { audit } from "./audit.js";
import { ForbiddenError, InvalidStateError, NotFoundError, ValidationError } from "./errors.js";
import { tryEnqueueInviteMail } from "./mail/invite-mail.js";
import type { MailTemplates } from "./mail/templates.js";
import type { DbOrTx } from "./tenancy/context.js";
import { createBootstrapInvite, expireInvitesCreatedBy } from "./tenancy/invites.js";
import { createTenant, isValidTimezone } from "./tenancy/tenants.js";

const FIND_USERS_LIMIT = 50;
const REASON_MAX = 500;

export type PlatformActor = {
  readonly db: Db;
  readonly userId: string;
  readonly __platform: true;
};

/**
 * Role and ban state come from the DB, never from a session: a revoked or banned admin loses reach at once.
 * A platform change outside this file calls it inside its own transaction.
 */
export async function assertPlatformAdmin(db: DbOrTx, userId: string): Promise<void> {
  const [row] = await db
    .select({ role: schema.user.role, banned: schema.user.banned })
    .from(schema.user)
    .where(eq(schema.user.id, userId));
  if (!row || row.role !== "admin" || row.banned) throw new ForbiddenError("not_platform_admin");
}

/** The only way to build a PlatformActor; every function below takes one. */
export async function asPlatformActor(db: Db, userId: string): Promise<PlatformActor> {
  await assertPlatformAdmin(db, userId);
  return { db, userId, __platform: true };
}

const platformAudit = (actor: PlatformActor) => ({ tenantId: null, userId: actor.userId });

function requireText(path: string, value: string, max: number): string {
  const v = value.trim();
  if (!v || v.length > max) throw new ValidationError([{ path, message: "invalid" }]);
  return v;
}

export function isUniqueViolation(e: unknown): boolean {
  let cur: unknown = e;
  for (let i = 0; i < 5 && cur && typeof cur === "object"; i++) {
    if ((cur as { code?: unknown }).code === "23505") return true;
    cur = (cur as { cause?: unknown }).cause;
  }
  return false;
}

export async function listTenants(actor: PlatformActor): Promise<
  {
    id: string;
    name: string;
    slug: string;
    timezone: string;
    memberCount: number;
    createdAt: Date;
    suspendedAt: Date | null;
  }[]
> {
  await assertPlatformAdmin(actor.db, actor.userId);
  const t = schema.tenants;
  const m = schema.memberships;
  return actor.db
    .select({
      id: t.id,
      name: t.name,
      slug: t.slug,
      timezone: t.timezone,
      memberCount: sql<number>`count(${m.id}) filter (where ${m.disabledAt} is null)`.mapWith(Number),
      createdAt: t.createdAt,
      suspendedAt: t.suspendedAt,
    })
    .from(t)
    .leftJoin(m, eq(m.tenantId, t.id))
    .groupBy(t.id)
    .orderBy(asc(t.name), asc(t.id));
}

export type CreateTenantWithAdminInput = {
  name: string;
  slug: string;
  timezone: string;
  adminEmail: string;
  /** Omitted when the server cannot send mail: the caller then shows the invite link instead. */
  /** `locale` is the language the invite mail goes out in; `roleLabel` must be in it. */
  mail?: { templates: MailTemplates; baseUrl: string; mailDomain: string; roleLabel: string; locale: Locale };
};

/**
 * Tenant, first-admin invite, `core.invite` outbox row and audit commit together. The caller runs
 * `dispatchNow(mailId)` after this returns; a mail failure never aborts creation (`mailError` is set).
 */
export async function createTenantWithAdmin(
  actor: PlatformActor,
  input: CreateTenantWithAdminInput,
): Promise<{
  tenantId: string;
  inviteToken: string;
  inviteId: string;
  mailId: string | null;
  mailError: unknown;
}> {
  const name = requireText("name", input.name, 200);
  const slug = requireText("slug", input.slug, 63);
  if (!isValidTimezone(input.timezone)) {
    throw new ValidationError([{ path: "timezone", message: "invalid_timezone" }]);
  }
  try {
    return await actor.db.transaction(async (tx) => {
      await assertPlatformAdmin(tx, actor.userId);
      const [taken] = await tx
        .select({ id: schema.tenants.id })
        .from(schema.tenants)
        .where(eq(schema.tenants.slug, slug));
      if (taken) throw new InvalidStateError("slug_taken");
      const { id: tenantId } = await createTenant(tx, { name, slug, timezone: input.timezone });
      const invite = await createBootstrapInvite(tx, { tenantId, email: input.adminEmail });
      const queued = input.mail
        ? await tryEnqueueInviteMail(tx, input.mail.templates, {
            tenantId,
            inviteId: invite.inviteId,
            token: invite.token,
            email: input.adminEmail.trim().toLowerCase(),
            role: "admin",
            roleLabel: input.mail.roleLabel,
            baseUrl: input.mail.baseUrl,
            mailDomain: input.mail.mailDomain,
            locale: input.mail.locale,
            expiresAt: invite.expiresAt,
            tz: input.timezone,
          })
        : null;
      await audit(
        tx,
        { tenantId, userId: actor.userId },
        {
          action: "tenant.create",
          targetType: "tenant",
          targetId: tenantId,
          summary: { name, slug, timezone: input.timezone },
        },
      );
      return {
        tenantId,
        inviteToken: invite.token,
        inviteId: invite.inviteId,
        mailId: queued?.id ?? null,
        mailError: queued?.error ?? null,
      };
    });
  } catch (e) {
    // Two concurrent creations with the same slug: the unique index decides.
    if (isUniqueViolation(e)) throw new InvalidStateError("slug_taken");
    throw e;
  }
}

export type ReissueTenantAdminInviteInput = {
  tenantId: string;
  /** Same shape and meaning as in `createTenantWithAdmin`. */
  mail?: CreateTenantWithAdminInput["mail"];
};

/**
 * A new first-admin link for a tenant whose first admin never joined, sent to the email of its latest
 * bootstrap invite. Earlier unused bootstrap links expire; refused once an active admin exists.
 */
export async function reissueTenantAdminInvite(
  actor: PlatformActor,
  input: ReissueTenantAdminInviteInput,
): Promise<{ token: string; email: string; mailId: string | null; mailError: unknown }> {
  return actor.db.transaction(async (tx) => {
    await assertPlatformAdmin(tx, actor.userId);
    const inv = schema.invites;
    const [last] = await tx
      .select({ email: inv.email })
      .from(inv)
      .where(and(eq(inv.tenantId, input.tenantId), eq(inv.role, "admin"), isNull(inv.createdBy)))
      .orderBy(desc(inv.createdAt), desc(inv.id))
      .limit(1);
    if (!last) throw new NotFoundError("invite");
    const [tenant] = await tx
      .select({ timezone: schema.tenants.timezone })
      .from(schema.tenants)
      .where(eq(schema.tenants.id, input.tenantId));
    if (!tenant) throw new NotFoundError("tenant");
    const invite = await createBootstrapInvite(tx, { tenantId: input.tenantId, email: last.email });
    const queued = input.mail
      ? await tryEnqueueInviteMail(tx, input.mail.templates, {
          tenantId: input.tenantId,
          inviteId: invite.inviteId,
          token: invite.token,
          email: last.email,
          role: "admin",
          roleLabel: input.mail.roleLabel,
          baseUrl: input.mail.baseUrl,
          mailDomain: input.mail.mailDomain,
          locale: input.mail.locale,
          expiresAt: invite.expiresAt,
          tz: tenant.timezone,
        })
      : null;
    await audit(
      tx,
      { tenantId: input.tenantId, userId: actor.userId },
      {
        action: "tenant.reinvite",
        targetType: "tenant",
        targetId: input.tenantId,
        summary: { email: last.email },
      },
    );
    return { token: invite.token, email: last.email, mailId: queued?.id ?? null, mailError: queued?.error ?? null };
  });
}

export async function renameTenant(
  actor: PlatformActor,
  tenantId: string,
  newName: string,
): Promise<void> {
  const name = requireText("name", newName, 200);
  await actor.db.transaction(async (tx) => {
    await assertPlatformAdmin(tx, actor.userId);
    const [current] = await tx
      .select({ name: schema.tenants.name })
      .from(schema.tenants)
      .where(eq(schema.tenants.id, tenantId))
      .for("update");
    if (!current) throw new NotFoundError("tenant");
    await tx.update(schema.tenants).set({ name }).where(eq(schema.tenants.id, tenantId));
    await audit(
      tx,
      { tenantId, userId: actor.userId },
      {
        action: "tenant.rename",
        targetType: "tenant",
        targetId: tenantId,
        summary: { from: current.name, to: name },
      },
    );
  });
}

/**
 * Takes a workspace offline: its members get no context, its public pages answer as if they did not exist
 * and its open invites read as invalid. Data is kept. A platform event, so the workspace never sees the reason.
 */
export async function suspendTenant(
  actor: PlatformActor,
  input: { tenantId: string; reason: string },
): Promise<void> {
  const reason = requireText("reason", input.reason, REASON_MAX);
  await actor.db.transaction(async (tx) => {
    await assertPlatformAdmin(tx, actor.userId);
    const updated = await tx
      .update(schema.tenants)
      .set({ suspendedAt: sql`now()`, suspendedReason: reason })
      .where(eq(schema.tenants.id, input.tenantId))
      .returning({ id: schema.tenants.id });
    if (updated.length === 0) throw new NotFoundError("tenant");
    await audit(tx, platformAudit(actor), {
      action: "tenant.suspend",
      targetType: "tenant",
      targetId: input.tenantId,
      summary: { reason },
    });
  });
}

export async function liftTenantSuspension(actor: PlatformActor, tenantId: string): Promise<void> {
  await actor.db.transaction(async (tx) => {
    await assertPlatformAdmin(tx, actor.userId);
    const updated = await tx
      .update(schema.tenants)
      .set({ suspendedAt: null, suspendedReason: null })
      .where(eq(schema.tenants.id, tenantId))
      .returning({ id: schema.tenants.id });
    if (updated.length === 0) throw new NotFoundError("tenant");
    await audit(tx, platformAudit(actor), {
      action: "tenant.unsuspend",
      targetType: "tenant",
      targetId: tenantId,
    });
  });
}

export async function findUsers(
  actor: PlatformActor,
  emailQuery: string,
): Promise<
  {
    id: string;
    email: string;
    name: string;
    role: string | null;
    banned: boolean;
    memberships: { tenantName: string; role: string; disabled: boolean }[];
  }[]
> {
  await assertPlatformAdmin(actor.db, actor.userId);
  const u = schema.user;
  // The query is data, not a pattern: \, % and _ are escaped so "_" cannot match any character.
  const escaped = emailQuery.trim().replace(/[\\%_]/g, "\\$&");
  const users = await actor.db
    .select({ id: u.id, email: u.email, name: u.name, role: u.role, banned: u.banned })
    .from(u)
    .where(sql`${u.email} ilike ${`%${escaped}%`} escape '\\'`)
    .orderBy(asc(u.email), asc(u.id))
    .limit(FIND_USERS_LIMIT);
  if (users.length === 0) return [];
  const rows = await actor.db
    .select({
      userId: schema.memberships.userId,
      tenantName: schema.tenants.name,
      role: schema.memberships.role,
      disabledAt: schema.memberships.disabledAt,
    })
    .from(schema.memberships)
    .innerJoin(schema.tenants, eq(schema.tenants.id, schema.memberships.tenantId))
    .where(
      inArray(
        schema.memberships.userId,
        users.map((x) => x.id),
      ),
    )
    .orderBy(asc(schema.tenants.name), asc(schema.memberships.id));
  return users.map((x) => ({
    ...x,
    memberships: rows
      .filter((r) => r.userId === x.id)
      .map((r) => ({ tenantName: r.tenantName, role: r.role, disabled: r.disabledAt !== null })),
  }));
}

export async function banUser(
  actor: PlatformActor,
  input: { userId: string; reason: string },
): Promise<void> {
  const reason = requireText("reason", input.reason, REASON_MAX);
  if (input.userId === actor.userId) throw new InvalidStateError("cannot_ban_self");
  await actor.db.transaction(async (tx) => {
    await assertPlatformAdmin(tx, actor.userId);
    // The user row first: a sign-in racing this transaction sees banned=true or waits on the row.
    const updated = await tx
      .update(schema.user)
      .set({ banned: true, banReason: reason, banExpires: null })
      .where(eq(schema.user.id, input.userId))
      .returning({ id: schema.user.id });
    if (updated.length === 0) throw new NotFoundError("user");
    await tx.delete(schema.session).where(eq(schema.session.userId, input.userId));
    // An invite the banned user minted must not let them (or their invitee) back in.
    await expireInvitesCreatedBy(tx, input.userId);
    await audit(tx, platformAudit(actor), {
      action: "user.ban",
      targetType: "user",
      targetId: input.userId,
      summary: { reason },
    });
  });
}

export async function unbanUser(
  actor: PlatformActor,
  input: { userId: string; reason: string },
): Promise<void> {
  const reason = requireText("reason", input.reason, REASON_MAX);
  await actor.db.transaction(async (tx) => {
    await assertPlatformAdmin(tx, actor.userId);
    const updated = await tx
      .update(schema.user)
      .set({ banned: false, banReason: null, banExpires: null })
      .where(eq(schema.user.id, input.userId))
      .returning({ id: schema.user.id });
    if (updated.length === 0) throw new NotFoundError("user");
    await audit(tx, platformAudit(actor), {
      action: "user.unban",
      targetType: "user",
      targetId: input.userId,
      summary: { reason },
    });
  });
}
