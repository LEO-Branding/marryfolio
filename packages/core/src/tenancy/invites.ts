import { createHash, randomBytes } from "node:crypto";
import { removeUserAfterFailure, type Auth } from "@app/auth";
import { and, eq, inArray, isNull, or, schema, sql, type Db } from "@app/db";
import { createAccount } from "../accounts.js";
import { actorOf, audit } from "../audit.js";
import { ForbiddenError, InvalidStateError, NotFoundError } from "../errors.js";
import { assertCan, type DbOrTx, type TenantContext } from "./context.js";

const INVITE_TTL_DAYS = 7;

// Lookup goes through the DB unique index on token_hash; the hash is never compared in JS.
function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

const normalizeEmail = (email: string) => email.trim().toLowerCase();

async function insertInvite(
  db: DbOrTx,
  input: { tenantId: string; email: string; role: string; createdBy: string | null },
): Promise<{ inviteId: string; token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString("base64url");
  const [row] = await db
    .insert(schema.invites)
    .values({
      tenantId: input.tenantId,
      email: normalizeEmail(input.email),
      role: input.role,
      tokenHash: hashToken(token),
      expiresAt: sql`now() + make_interval(days => ${INVITE_TTL_DAYS})`,
      createdBy: input.createdBy,
    })
    .returning({ id: schema.invites.id, expiresAt: schema.invites.expiresAt });
  if (!row) throw new Error("invite insert returned no row");
  return { inviteId: row.id, token, expiresAt: row.expiresAt };
}

/** `dailyLimit` caps the invites of one workspace in 24 hours; without it there is no cap. */
export async function createInvite(
  ctx: TenantContext,
  input: { email: string; role: string },
  opts: { dailyLimit?: number } = {},
): Promise<{ inviteId: string; token: string; expiresAt: Date }> {
  assertCan(ctx, "staff.manage");
  if (!ctx.policy.isRole(input.role)) throw new InvalidStateError("role_not_allowed");
  // admin is the base-reserved role (spec D3): staff.manage alone must not mint admins.
  if (input.role === "admin" && ctx.role !== "admin") throw new ForbiddenError();
  return ctx.db.transaction(async (tx) => {
    if (opts.dailyLimit !== undefined) await assertUnderDailyLimit(tx, ctx.tenantId, opts.dailyLimit);
    const invite = await insertInvite(tx, {
      tenantId: ctx.tenantId,
      email: input.email,
      role: input.role,
      createdBy: ctx.userId,
    });
    await audit(tx, actorOf(ctx), {
      action: "invite.create",
      targetType: "invite",
      targetId: invite.inviteId,
      summary: { email: normalizeEmail(input.email), role: input.role },
    });
    return invite;
  });
}

async function assertUnderDailyLimit(tx: DbOrTx, tenantId: string, limit: number): Promise<void> {
  // Counting and inserting must not interleave, or concurrent invites all pass the same count.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`invites:${tenantId}`}, 0))`);
  const [row] = await tx
    .select({ n: sql<number>`count(*)`.mapWith(Number) })
    .from(schema.invites)
    .where(
      and(eq(schema.invites.tenantId, tenantId), sql`${schema.invites.createdAt} > now() - interval '24 hours'`),
    );
  if ((row?.n ?? 0) >= limit) throw new InvalidStateError("invite_limit");
}

/**
 * System entry for the bootstrap job: the first admin invite of a tenant, with no acting user.
 * Refuses once an active (not disabled, not banned) admin exists, and expires every earlier unused bootstrap invite first, so a
 * leaked older link cannot outlive the newest one.
 */
export async function createBootstrapInvite(
  db: DbOrTx,
  input: { tenantId: string; email: string },
): Promise<{ inviteId: string; token: string; expiresAt: Date }> {
  return db.transaction(async (tx) => {
    // Lock the tenant row so two concurrent bootstraps serialize on the admin check.
    const [tenant] = await tx
      .select({ id: schema.tenants.id })
      .from(schema.tenants)
      .where(eq(schema.tenants.id, input.tenantId))
      .for("update");
    if (!tenant) throw new NotFoundError("tenant");
    const [admin] = await tx
      .select({ id: schema.memberships.id })
      .from(schema.memberships)
      .innerJoin(schema.user, eq(schema.user.id, schema.memberships.userId))
      .where(
        and(
          eq(schema.memberships.tenantId, input.tenantId),
          eq(schema.memberships.role, "admin"),
          isNull(schema.memberships.disabledAt),
          // A banned admin cannot sign in, so it must not block recovering the tenant.
          or(isNull(schema.user.banned), eq(schema.user.banned, false)),
        ),
      )
      .limit(1);
    if (admin) throw new InvalidStateError("tenant_has_admin");
    await tx
      .update(schema.invites)
      .set({ expiresAt: sql`now()` })
      .where(
        and(
          eq(schema.invites.tenantId, input.tenantId),
          eq(schema.invites.role, "admin"),
          isNull(schema.invites.createdBy),
          isNull(schema.invites.usedAt),
        ),
      );
    return insertInvite(tx, {
      tenantId: input.tenantId,
      email: input.email,
      role: "admin",
      createdBy: null,
    });
  });
}

/**
 * Classifies a token without consuming it. An invite to a suspended workspace is invalid. "Used" wins over "expired". Deliberately says nothing about
 * whether the email already has an account (no enumeration through a link the inviter can mint).
 */
export async function peekInvite(
  db: Db,
  token: string,
): Promise<{ tenantName: string; role: string; email: string }> {
  const [row] = await db
    .select({
      tenantName: schema.tenants.name,
      role: schema.invites.role,
      email: schema.invites.email,
      used: sql<boolean>`${schema.invites.usedAt} is not null`,
      expired: sql<boolean>`${schema.invites.expiresAt} <= now()`,
    })
    .from(schema.invites)
    .innerJoin(schema.tenants, eq(schema.tenants.id, schema.invites.tenantId))
    .where(and(eq(schema.invites.tokenHash, hashToken(token)), isNull(schema.tenants.suspendedAt)));
  if (!row) throw new InvalidStateError("invite_invalid");
  if (row.used) throw new InvalidStateError("invite_used");
  if (row.expired) throw new InvalidStateError("invite_expired");
  return { tenantName: row.tenantName, role: row.role, email: row.email };
}

type Claim = { inviteId: string; tenantId: string; role: string; email: string };

/** Atomically consumes the invite: of N concurrent callers exactly one gets a row back. */
async function claimInvite(db: Db, token: string): Promise<Claim> {
  const [row] = await db
    .update(schema.invites)
    .set({ usedAt: sql`now()` })
    .where(
      and(
        eq(schema.invites.tokenHash, hashToken(token)),
        isNull(schema.invites.usedAt),
        sql`${schema.invites.expiresAt} > now()`,
        inArray(
          schema.invites.tenantId,
          db.select({ id: schema.tenants.id }).from(schema.tenants).where(isNull(schema.tenants.suspendedAt)),
        ),
      ),
    )
    .returning({
      inviteId: schema.invites.id,
      tenantId: schema.invites.tenantId,
      role: schema.invites.role,
      email: schema.invites.email,
    });
  if (row) return row;
  await peekInvite(db, token); // throws the precise reason
  // Raced with a release/expiry between the two statements: report as used rather than guess.
  throw new InvalidStateError("invite_used");
}

async function releaseInvite(db: Db, inviteId: string): Promise<void> {
  await db.update(schema.invites).set({ usedAt: null }).where(eq(schema.invites.id, inviteId));
}

// The membership and its invite.accept audit row commit together.
async function addMembership(
  db: Db,
  input: { tenantId: string; userId: string; role: string },
  inviteId: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.insert(schema.memberships).values(input);
    await audit(
      tx,
      { tenantId: input.tenantId, userId: input.userId },
      {
        action: "invite.accept",
        targetType: "invite",
        targetId: inviteId,
        summary: { role: input.role },
      },
    );
  });
}

// A disabled membership still occupies unique (tenant_id, user_id), so it blocks a join too.
async function hasMembershipRow(db: Db, tenantId: string, userId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: schema.memberships.id })
    .from(schema.memberships)
    .where(and(eq(schema.memberships.tenantId, tenantId), eq(schema.memberships.userId, userId)))
    .limit(1);
  return row !== undefined;
}

/**
 * New-account path only: creates the account for the invite's email. An email that already has an
 * account is always email_taken (no password is ever accepted for an existing account), so a link
 * is never a password oracle.
 */
export async function acceptInvite(
  db: Db,
  auth: Auth,
  input: { token: string; name: string; password: string },
): Promise<{ userId: string; tenantId: string }> {
  const claim = await claimInvite(db, input.token);
  let createdUserId: string | undefined;
  try {
    const { userId } = await createAccount(auth, {
      email: claim.email,
      name: input.name,
      password: input.password,
    });
    createdUserId = userId;
    await addMembership(db, { tenantId: claim.tenantId, userId, role: claim.role }, claim.inviteId);
    return { userId, tenantId: claim.tenantId };
  } catch (e) {
    // Undo the user first so the email is not left taken; a failure here is attached to `e`.
    if (createdUserId) await removeUserAfterFailure(auth, createdUserId, e);
    await releaseInvite(db, claim.inviteId);
    throw e;
  }
  // Remaining window: a process crash between claim and addMembership leaves a used invite
  // (and possibly a user without membership); the claim and the user write cannot share one transaction.
}

/**
 * Existing-account path: the caller is the signed-in user (`userId` from a validated session, never
 * client input) and must own the invite's email. Creates no session; the caller is already signed in.
 * Every refusal happens before the invite is claimed, so a wrong or missing session never burns it.
 */
export async function acceptInviteAsExisting(
  db: Db,
  input: { token: string; userId: string | null },
): Promise<{ userId: string; tenantId: string }> {
  const invite = await peekInvite(db, input.token);
  if (!input.userId) throw new InvalidStateError("invite_signin_required");
  const [me] = await db
    .select({ email: schema.user.email })
    .from(schema.user)
    .where(eq(schema.user.id, input.userId));
  if (!me || normalizeEmail(me.email) !== normalizeEmail(invite.email)) {
    throw new InvalidStateError("invite_wrong_account");
  }
  const claim = await claimInvite(db, input.token);
  try {
    if (await hasMembershipRow(db, claim.tenantId, input.userId)) {
      throw new InvalidStateError("email_taken");
    }
    await addMembership(db, { tenantId: claim.tenantId, userId: input.userId, role: claim.role }, claim.inviteId);
    return { userId: input.userId, tenantId: claim.tenantId };
  } catch (e) {
    await releaseInvite(db, claim.inviteId);
    throw e;
  }
}

/**
 * Expires every unused invite `userId` created (optionally only in `tenantId`). Called when that user
 * loses the right to invite (demotion, ban), so an invite minted earlier cannot undo it.
 */
export async function expireInvitesCreatedBy(
  db: DbOrTx,
  userId: string,
  opts: { tenantId?: string } = {},
): Promise<void> {
  await db
    .update(schema.invites)
    .set({ expiresAt: sql`now()` })
    .where(
      and(
        eq(schema.invites.createdBy, userId),
        isNull(schema.invites.usedAt),
        opts.tenantId ? eq(schema.invites.tenantId, opts.tenantId) : undefined,
      ),
    );
}
