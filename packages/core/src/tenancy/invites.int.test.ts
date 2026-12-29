import { randomUUID } from "node:crypto";
import { createAuth, type Auth } from "@app/auth";
import { and, eq, schema, sql } from "@app/db";
import { afterAll, describe, expect, it } from "vitest";
import { ForbiddenError, InvalidStateError, ValidationError } from "../errors.js";
import { addMember, closeTestDb, makeTenantCtx, STAFF_MANAGER_POLICY, testDb } from "../test/db.js";
import {
  acceptInvite,
  acceptInviteAsExisting,
  createBootstrapInvite,
  createInvite,
  expireInvitesCreatedBy,
  peekInvite,
} from "./invites.js";
import { createTenant } from "./tenants.js";

const db = testDb();
afterAll(closeTestDb);

const auth: Auth = createAuth({ db, secret: "x".repeat(32), baseURL: "http://localhost:3000" });
const PASSWORD = "password-123";
const email = () => `${randomUUID()}@example.test`;

async function memberCount(tenantId: string): Promise<number> {
  const rows = await db
    .select()
    .from(schema.memberships)
    .where(eq(schema.memberships.tenantId, tenantId));
  return rows.length;
}

async function expectReason(p: Promise<unknown>, reason: string): Promise<void> {
  const err = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(InvalidStateError);
  expect((err as InvalidStateError).code).toBe(reason);
}

describe("invites", () => {
  it("accept creates a membership with the invite role and stores only a hash", async () => {
    const admin = await makeTenantCtx(db);
    const addr = email();
    const { token, inviteId } = await createInvite(admin, { email: addr.toUpperCase(), role: "member" });
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const [row] = await db.select().from(schema.invites).where(eq(schema.invites.id, inviteId));
    expect(row?.tokenHash).not.toContain(token);
    expect(row?.email).toBe(addr);
    expect(row?.expiresAt.getTime()).toBeGreaterThan(Date.now() + 6 * 86400_000);

    expect(await peekInvite(db, token)).toEqual({
      tenantName: expect.any(String),
      role: "member",
      email: addr,
    });

    const { userId, tenantId } = await acceptInvite(db, auth, { token, name: "N", password: PASSWORD });
    expect(tenantId).toBe(admin.tenantId);
    const [m] = await db
      .select()
      .from(schema.memberships)
      .where(eq(schema.memberships.userId, userId));
    expect(m?.tenantId).toBe(admin.tenantId);
    expect(m?.role).toBe("member");
    const [u] = await db.select().from(schema.user).where(eq(schema.user.id, userId));
    expect(u?.email).toBe(addr);
  });

  it("a too-short password is a core ValidationError and does not burn the invite", async () => {
    const admin = await makeTenantCtx(db);
    const { token } = await createInvite(admin, { email: email(), role: "member" });
    const err = await acceptInvite(db, auth, { token, name: "N", password: "x" }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ValidationError);
    await acceptInvite(db, auth, { token, name: "N", password: PASSWORD });
  });

  it("second accept of the same token is invite_used", async () => {
    const admin = await makeTenantCtx(db);
    const { token } = await createInvite(admin, { email: email(), role: "member" });
    await acceptInvite(db, auth, { token, name: "A", password: PASSWORD });
    await expectReason(acceptInvite(db, auth, { token, name: "B", password: PASSWORD }), "invite_used");
    await expectReason(peekInvite(db, token), "invite_used");
    expect(await memberCount(admin.tenantId)).toBe(2);
  });

  it("concurrent accept creates one membership", async () => {
    const admin = await makeTenantCtx(db);
    const { token } = await createInvite(admin, { email: email(), role: "member" });
    const r = await Promise.allSettled([
      acceptInvite(db, auth, { token, name: "A", password: PASSWORD }),
      acceptInvite(db, auth, { token, name: "B", password: PASSWORD }),
    ]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const rejected = r.find((x) => x.status === "rejected");
    expect((rejected as PromiseRejectedResult).reason).toMatchObject({ code: "invite_used" });
    expect(await memberCount(admin.tenantId)).toBe(2);
  });

  it("expired invite is invite_expired", async () => {
    const admin = await makeTenantCtx(db);
    const { token } = await createInvite(admin, { email: email(), role: "member" });
    await db
      .update(schema.invites)
      .set({ expiresAt: sql`now() - interval '1 minute'` })
      .where(eq(schema.invites.tenantId, admin.tenantId));
    await expectReason(peekInvite(db, token), "invite_expired");
    await expectReason(acceptInvite(db, auth, { token, name: "A", password: PASSWORD }), "invite_expired");
    expect(await memberCount(admin.tenantId)).toBe(1);
  });

  it("used wins over expired", async () => {
    const admin = await makeTenantCtx(db);
    const { token } = await createInvite(admin, { email: email(), role: "member" });
    await db
      .update(schema.invites)
      .set({ usedAt: sql`now()`, expiresAt: sql`now() - interval '1 minute'` })
      .where(eq(schema.invites.tenantId, admin.tenantId));
    await expectReason(peekInvite(db, token), "invite_used");
  });

  it("unknown token is invite_invalid", async () => {
    await expectReason(peekInvite(db, "nope"), "invite_invalid");
    await expectReason(acceptInvite(db, auth, { token: "nope", name: "A", password: PASSWORD }), "invite_invalid");
  });

  it("a failed membership insert leaves no orphan user and the invite stays usable", async () => {
    const admin = await makeTenantCtx(db);
    const addr = email();
    const { token } = await createInvite(admin, { email: addr, role: "member" });
    // Test-only trigger scoped to this tenant: the membership insert fails after the user was created.
    const fn = `t8_fail_${admin.tenantId.replaceAll("-", "")}`;
    await db.execute(
      sql.raw(
        `create function ${fn}() returns trigger language plpgsql as $$ begin raise exception 'forced membership failure'; end $$`,
      ),
    );
    await db.execute(
      sql.raw(
        `create trigger ${fn} before insert on memberships for each row when (new.tenant_id = '${admin.tenantId}') execute function ${fn}()`,
      ),
    );
    try {
      await expect(acceptInvite(db, auth, { token, name: "A", password: PASSWORD })).rejects.toThrow();
    } finally {
      await db.execute(sql.raw(`drop trigger ${fn} on memberships`));
      await db.execute(sql.raw(`drop function ${fn}()`));
    }
    const orphan = await db.select().from(schema.user).where(eq(schema.user.email, addr));
    expect(orphan).toHaveLength(0);
    const { userId } = await acceptInvite(db, auth, { token, name: "A", password: PASSWORD });
    expect(userId).toBeTruthy();
    expect(await memberCount(admin.tenantId)).toBe(2);
  });

  it("a member cannot create invites", async () => {
    const admin = await makeTenantCtx(db);
    const member = await addMember(admin, "member");
    await expect(createInvite(member, { email: email(), role: "member" })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it("staff.manage alone cannot invite an admin; an admin can", async () => {
    const admin = await makeTenantCtx(db, STAFF_MANAGER_POLICY);
    const manager = await addMember(admin, "member");
    await expect(createInvite(manager, { email: email(), role: "admin" })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(createInvite(manager, { email: email(), role: "member" })).resolves.toBeTruthy();
    await expect(createInvite(admin, { email: email(), role: "admin" })).resolves.toBeTruthy();
  });

  it("peekInvite exposes no account signal, for a fresh or an existing email", async () => {
    const admin = await makeTenantCtx(db);
    const [self] = await db.select().from(schema.user).where(eq(schema.user.id, admin.userId));
    const fresh = await createInvite(admin, { email: email(), role: "member" });
    const existing = await createInvite(admin, { email: self!.email, role: "member" });
    for (const { token } of [fresh, existing]) {
      expect(Object.keys(await peekInvite(db, token)).sort()).toEqual(["email", "role", "tenantName"]);
    }
  });

  it("createInvite rejects a role the policy does not know", async () => {
    const admin = await makeTenantCtx(db);
    await expectReason(createInvite(admin, { email: email(), role: "ghost" }), "role_not_allowed");
  });

  it("invites are tenant-isolated", async () => {
    const a = await makeTenantCtx(db);
    const b = await makeTenantCtx(db);
    const { token, inviteId } = await createInvite(a, { email: email(), role: "member" });
    const inB = await db
      .select()
      .from(schema.invites)
      .where(eq(schema.invites.tenantId, b.tenantId));
    expect(inB).toEqual([]);
    const [row] = await db.select().from(schema.invites).where(eq(schema.invites.id, inviteId));
    expect(row?.tenantId).toBe(a.tenantId);

    const { userId, tenantId } = await acceptInvite(db, auth, { token, name: "N", password: PASSWORD });
    expect(tenantId).toBe(a.tenantId);
    const other = await db
      .select()
      .from(schema.memberships)
      .where(and(eq(schema.memberships.tenantId, b.tenantId), eq(schema.memberships.userId, userId)));
    expect(other).toEqual([]);
  });
});

describe("createBootstrapInvite", () => {
  it("creates an admin invite with no creator, and refuses once the tenant has an admin", async () => {
    const { id: tenantId } = await createTenant(db, { name: "Boot", slug: `boot-${randomUUID()}` });
    const addr = email();
    const { token } = await createBootstrapInvite(db, { tenantId, email: addr });
    expect(await peekInvite(db, token)).toEqual({
      tenantName: "Boot",
      role: "admin",
      email: addr,
    });
    const [row] = await db.select().from(schema.invites).where(eq(schema.invites.tenantId, tenantId));
    expect(row?.createdBy).toBeNull();

    await acceptInvite(db, auth, { token, name: "O", password: PASSWORD });
    await expectReason(createBootstrapInvite(db, { tenantId, email: email() }), "tenant_has_admin");
  });

  it("a newer bootstrap invite expires the older unused ones", async () => {
    const { id: tenantId } = await createTenant(db, { name: "Boot2", slug: `boot-${randomUUID()}` });
    const first = await createBootstrapInvite(db, { tenantId, email: email() });
    const second = await createBootstrapInvite(db, { tenantId, email: email() });
    await acceptInvite(db, auth, { token: second.token, name: "O", password: PASSWORD });
    await expectReason(
      acceptInvite(db, auth, { token: first.token, name: "X", password: PASSWORD }),
      "invite_expired",
    );
    expect(await memberCount(tenantId)).toBe(1);
  });

  it("a tenant whose only admin is banned can get a new bootstrap invite; an unbanned admin still blocks", async () => {
    const a = await makeTenantCtx(db);
    await expectReason(createBootstrapInvite(db, { tenantId: a.tenantId, email: email() }), "tenant_has_admin");
    await db.update(schema.user).set({ banned: true }).where(eq(schema.user.id, a.userId));
    const { token } = await createBootstrapInvite(db, { tenantId: a.tenantId, email: email() });
    expect(await peekInvite(db, token)).toMatchObject({ role: "admin" });
    await db.update(schema.user).set({ banned: false }).where(eq(schema.user.id, a.userId));
    await expectReason(createBootstrapInvite(db, { tenantId: a.tenantId, email: email() }), "tenant_has_admin");
  });

  it("an unknown tenant is not found", async () => {
    await expect(createBootstrapInvite(db, { tenantId: randomUUID(), email: email() })).rejects.toThrow(
      "tenant not found",
    );
  });
});

describe("invites.created_by", () => {
  it("is nulled, and the invite kept, when its creator is deleted", async () => {
    const admin = await makeTenantCtx(db);
    const { token } = await createInvite(admin, { email: email(), role: "member" });
    const tenantInvites = () =>
      db.select().from(schema.invites).where(eq(schema.invites.tenantId, admin.tenantId));
    expect((await tenantInvites())[0]?.createdBy).toBe(admin.userId);

    // memberships.user_id cascades, so deleting the user leaves only the invite referencing it.
    await db.delete(schema.user).where(eq(schema.user.id, admin.userId));
    const rows = await tenantInvites();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.createdBy).toBeNull();
    expect(await peekInvite(db, token)).toMatchObject({ role: "member" });
  });
});

describe("invite for an existing account", () => {
  // An account created in tenant A through an invite, with a known password.
  async function accountInA() {
    const a = await makeTenantCtx(db);
    const addr = email();
    const { token } = await createInvite(a, { email: addr, role: "member" });
    const { userId } = await acceptInvite(db, auth, { token, name: "A", password: PASSWORD });
    return { addr, userId };
  }
  const membershipsOf = (userId: string) =>
    db.select().from(schema.memberships).where(eq(schema.memberships.userId, userId));

  it("the signed-in matching account accepts and gets the membership; email case is ignored", async () => {
    const { addr, userId } = await accountInA();
    const b = await makeTenantCtx(db);
    const { token } = await createInvite(b, { email: addr.toUpperCase(), role: "member" });
    expect(await acceptInviteAsExisting(db, { token, userId })).toEqual({ userId, tenantId: b.tenantId });
    expect(await membershipsOf(userId)).toHaveLength(2);
    await expectReason(peekInvite(db, token), "invite_used");
  });

  it("a signed-in different account is refused and the invite stays usable", async () => {
    const { addr } = await accountInA();
    const other = await accountInA();
    const b = await makeTenantCtx(db);
    const { token } = await createInvite(b, { email: addr, role: "member" });
    await expectReason(acceptInviteAsExisting(db, { token, userId: other.userId }), "invite_wrong_account");
    expect(await memberCount(b.tenantId)).toBe(1);
    expect(await peekInvite(db, token)).toMatchObject({ email: addr });
  });

  it("not signed in is refused with the sign-in requirement", async () => {
    const { addr } = await accountInA();
    const b = await makeTenantCtx(db);
    const { token } = await createInvite(b, { email: addr, role: "member" });
    await expectReason(acceptInviteAsExisting(db, { token, userId: null }), "invite_signin_required");
    expect(await memberCount(b.tenantId)).toBe(1);
  });

  it("the new-account path takes no password for an existing account: email_taken, no membership", async () => {
    const { addr, userId } = await accountInA();
    const b = await makeTenantCtx(db);
    const { token } = await createInvite(b, { email: addr, role: "member" });
    for (const password of [PASSWORD, "not-the-password-1"]) {
      await expectReason(acceptInvite(db, auth, { token, name: "x", password }), "email_taken");
    }
    expect(await membershipsOf(userId)).toHaveLength(1);
    expect(await memberCount(b.tenantId)).toBe(1);
  });

  it("an account that is still a member of the tenant stays email_taken", async () => {
    const admin = await makeTenantCtx(db);
    const addr = email();
    const first = await createInvite(admin, { email: addr, role: "member" });
    const { userId } = await acceptInvite(db, auth, { token: first.token, name: "A", password: PASSWORD });
    const second = await createInvite(admin, { email: addr, role: "member" });
    await expectReason(acceptInvite(db, auth, { token: second.token, name: "A", password: PASSWORD }), "email_taken");
    await expectReason(acceptInviteAsExisting(db, { token: second.token, userId }), "email_taken");
    expect(await memberCount(admin.tenantId)).toBe(2);
    // email_taken does not burn the link.
    expect(await peekInvite(db, second.token)).toMatchObject({ email: addr });
  });

  it("a manager in tenant A cannot gain a membership or a session for a tenant-B user via invites", async () => {
    const victim = await accountInA(); // exists only in its own tenant
    const a = await makeTenantCtx(db, STAFF_MANAGER_POLICY);
    const manager = await addMember(a, "member");
    const attacker = await accountInA();
    const sessionsOf = () =>
      db.select().from(schema.session).where(eq(schema.session.userId, victim.userId));
    const before = (await sessionsOf()).length;
    for (let i = 0; i < 3; i++) {
      const { token } = await createInvite(manager, { email: victim.addr, role: "member" });
      await expectReason(
        acceptInvite(db, auth, { token, name: "x", password: `guess-number-${i}-xx` }),
        "email_taken",
      );
      await expectReason(acceptInviteAsExisting(db, { token, userId: attacker.userId }), "invite_wrong_account");
      await expectReason(acceptInviteAsExisting(db, { token, userId: null }), "invite_signin_required");
    }
    expect(await membershipsOf(victim.userId)).toHaveLength(1);
    expect((await sessionsOf()).length).toBe(before);
  });
});

describe("expireInvitesCreatedBy", () => {
  it("expires only that user's unused invites, optionally limited to a tenant", async () => {
    const a = await makeTenantCtx(db);
    const second = await addMember(a, "admin");
    const mine = await createInvite(second, { email: email(), role: "member" });
    const others = await createInvite(a, { email: email(), role: "member" });
    const usedByMe = await createInvite(second, { email: email(), role: "member" });
    await acceptInvite(db, auth, { token: usedByMe.token, name: "U", password: PASSWORD });
    await expireInvitesCreatedBy(db, second.userId, { tenantId: randomUUID() });
    expect(await peekInvite(db, mine.token)).toMatchObject({ role: "member" });
    await expireInvitesCreatedBy(db, second.userId, { tenantId: a.tenantId });
    await expectReason(peekInvite(db, mine.token), "invite_expired");
    expect(await peekInvite(db, others.token)).toMatchObject({ role: "member" });
    await expectReason(peekInvite(db, usedByMe.token), "invite_used");
  });
});

describe("daily invite limit", () => {
  const invite = (ctx: Parameters<typeof createInvite>[0], dailyLimit?: number) =>
    createInvite(ctx, { email: email(), role: "member" }, dailyLimit === undefined ? undefined : { dailyLimit });

  it("refuses the 11th invite of a tenant in 24 hours, and only of that tenant", async () => {
    const admin = await makeTenantCtx(db);
    for (let i = 0; i < 10; i++) await invite(admin, 10);
    await expectReason(invite(admin, 10), "invite_limit");
    await expect(invite(await makeTenantCtx(db), 10)).resolves.toBeTruthy();
  });

  it("counts only the last 24 hours", async () => {
    const admin = await makeTenantCtx(db);
    for (let i = 0; i < 10; i++) await invite(admin, 10);
    await db
      .update(schema.invites)
      .set({ createdAt: sql`now() - interval '25 hours'` })
      .where(eq(schema.invites.tenantId, admin.tenantId));
    await expect(invite(admin, 10)).resolves.toBeTruthy();
  });

  it("holds under 12 concurrent calls", async () => {
    const admin = await makeTenantCtx(db);
    for (let i = 0; i < 9; i++) await invite(admin, 10);
    // Open every pooled connection first: calls that wait for a connection run one after another and cannot race.
    await Promise.all(Array.from({ length: 4 }, () => db.execute(sql`select pg_sleep(0.1)`)));
    const results = await Promise.allSettled(Array.from({ length: 12 }, () => invite(admin, 10)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const refused = results.filter((r) => r.status === "rejected");
    expect(new Set(refused.map((r) => (r.reason as InvalidStateError).code))).toEqual(new Set(["invite_limit"]));
  });

  it("has no limit without opts", async () => {
    const admin = await makeTenantCtx(db);
    for (let i = 0; i < 11; i++) await invite(admin);
  });
});
