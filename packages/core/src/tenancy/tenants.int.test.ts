import { randomUUID } from "node:crypto";
import { and, eq, schema, sql } from "@app/db";
import { afterAll, describe, expect, it } from "vitest";
import { ForbiddenError, InvalidStateError, NotFoundError, ValidationError } from "../errors.js";
import {
  addMember,
  ctxAs,
  closeTestDb,
  makeTenantCtx,
  makeUser,
  STAFF_MANAGER_POLICY,
  testDb,
} from "../test/db.js";
import { resolveContext, type TenantContext } from "./context.js";
import { createInvite, peekInvite } from "./invites.js";
import {
  changeRole,
  createTenant,
  getTenant,
  isMember,
  isValidTimezone,
  listMembers,
  setMemberDisabled,
  updateTenantProfile,
} from "./tenants.js";

const db = testDb();
afterAll(closeTestDb);

async function membershipId(ctx: TenantContext, userId: string): Promise<string> {
  const row = (await listMembers(ctx)).find((m) => m.userId === userId);
  if (!row) throw new Error("membership not found in test setup");
  return row.membershipId;
}

describe("tenants", () => {
  it("new tenant gets the default timezone", async () => {
    const ctx = await makeTenantCtx(db);
    const t = await getTenant(ctx);
    expect(t.timezone).toBe("Asia/Ho_Chi_Minh");
    expect(t.id).toBe(ctx.tenantId);
  });

  it("createTenant honours an explicit timezone", async () => {
    const { id } = await createTenant(db, {
      name: "X",
      slug: `x-${randomUUID()}`,
      timezone: "UTC",
    });
    const admin = await makeTenantCtx(db);
    expect((await getTenant({ ...admin, tenantId: id })).timezone).toBe("UTC");
  });

  it("updateTenantProfile accepts Asia/Ho_Chi_Minh and rejects Mars/Base", async () => {
    const admin = await makeTenantCtx(db);
    await updateTenantProfile(admin, { name: "Renamed", timezone: "UTC" });
    expect(await getTenant(admin)).toMatchObject({ name: "Renamed", timezone: "UTC" });
    await updateTenantProfile(admin, { name: "Renamed", timezone: "Asia/Ho_Chi_Minh" });
    expect((await getTenant(admin)).timezone).toBe("Asia/Ho_Chi_Minh");

    const err = await updateTenantProfile(admin, { name: "Bad", timezone: "Mars/Base" }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ValidationError);
    expect((err as ValidationError).issues[0]?.path).toBe("timezone");
    expect(await getTenant(admin)).toMatchObject({ name: "Renamed", timezone: "Asia/Ho_Chi_Minh" });
    expect(isValidTimezone("UTC")).toBe(true);
    expect(isValidTimezone("Mars/Base")).toBe(false);
  });

  it("updateTenantProfile requires settings.manage", async () => {
    const admin = await makeTenantCtx(db);
    const member = await addMember(admin, "member");
    await expect(
      updateTenantProfile(member, { name: "Nope", timezone: "UTC" }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("listMembers returns name/email/role ordered by join time, for any role", async () => {
    const admin = await makeTenantCtx(db);
    const member = await addMember(admin, "member");
    const rows = await listMembers(member);
    expect(rows.map((s) => s.userId)).toEqual([admin.userId, member.userId]);
    expect(rows.map((s) => s.role)).toEqual(["admin", "member"]);
    expect(rows[0]).toMatchObject({ name: "admin user", disabledAt: null });
    expect(rows[0]?.membershipId).toBeTruthy();
    expect(rows[0]?.email).toContain("@");
  });

  it("changeRole on the only admin is rejected with last_admin", async () => {
    const admin = await makeTenantCtx(db);
    const err = await changeRole(admin, {
      membershipId: await membershipId(admin, admin.userId),
      role: "member",
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InvalidStateError);
    expect((err as InvalidStateError).code).toBe("last_admin");
    expect((await listMembers(admin))[0]?.role).toBe("admin");
  });

  it("changeRole succeeds when there are two admins", async () => {
    const admin = await makeTenantCtx(db);
    const second = await addMember(admin, "admin");
    await changeRole(admin, {
      membershipId: await membershipId(admin, second.userId),
      role: "member",
    });
    expect((await listMembers(admin)).map((s) => s.role)).toEqual(["admin", "member"]);
  });

  it("demoting an admin expires the invites they created in that tenant, and only theirs", async () => {
    const admin = await makeTenantCtx(db);
    const second = await addMember(admin, "admin");
    const other = await makeTenantCtx(db);
    const secondInOther = ctxAs(other, second.userId, "admin");
    const addr = () => `${randomUUID()}@example.test`;
    const mine = await createInvite(second, { email: addr(), role: "admin" });
    const inOther = await createInvite(secondInOther, { email: addr(), role: "member" });
    const adminsOwn = await createInvite(admin, { email: addr(), role: "admin" });
    await changeRole(admin, { membershipId: await membershipId(admin, second.userId), role: "member" });
    await expect(peekInvite(db, mine.token)).rejects.toMatchObject({ code: "invite_expired" });
    expect(await peekInvite(db, inOther.token)).toMatchObject({ role: "member" });
    expect(await peekInvite(db, adminsOwn.token)).toMatchObject({ role: "admin" });
  });

  it("a role change that does not remove admin leaves invites alone", async () => {
    const admin = await makeTenantCtx(db, STAFF_MANAGER_POLICY);
    const manager = await addMember(admin, "member");
    const { token } = await createInvite(manager, { email: `${randomUUID()}@example.test`, role: "member" });
    await changeRole(admin, { membershipId: await membershipId(admin, manager.userId), role: "member" });
    expect(await peekInvite(db, token)).toMatchObject({ role: "member" });
  });

  it("an admin-to-admin change leaves that admin's invites alone", async () => {
    const admin = await makeTenantCtx(db);
    const second = await addMember(admin, "admin");
    const { token } = await createInvite(second, { email: `${randomUUID()}@example.test`, role: "admin" });
    await changeRole(admin, { membershipId: await membershipId(admin, second.userId), role: "admin" });
    expect(await peekInvite(db, token)).toMatchObject({ role: "admin" });
  });

  describe("admin is reserved to admins (staff.manage is not enough)", () => {
    it("a staff.manage member cannot promote to admin or demote an admin", async () => {
      const admin = await makeTenantCtx(db, STAFF_MANAGER_POLICY);
      const manager = await addMember(admin, "member");
      const peer = await addMember(admin, "member");
      const second = await addMember(admin, "admin");
      await expect(
        changeRole(manager, { membershipId: await membershipId(admin, peer.userId), role: "admin" }),
      ).rejects.toBeInstanceOf(ForbiddenError);
      await expect(
        changeRole(manager, { membershipId: await membershipId(admin, second.userId), role: "member" }),
      ).rejects.toBeInstanceOf(ForbiddenError);
      expect((await listMembers(admin)).map((s) => s.role)).toEqual(["admin", "member", "member", "admin"]);
    });

    it("a staff.manage member can still change non-admin roles; an admin can grant admin", async () => {
      const admin = await makeTenantCtx(db, STAFF_MANAGER_POLICY);
      const manager = await addMember(admin, "member");
      const peer = await addMember(admin, "member");
      const peerId = await membershipId(admin, peer.userId);
      await changeRole(manager, { membershipId: peerId, role: "member" });
      await changeRole(admin, { membershipId: peerId, role: "admin" });
      expect((await listMembers(admin)).map((s) => s.role)).toEqual(["admin", "member", "admin"]);
    });
  });

  it("changeRole rejects a role the policy does not know", async () => {
    const admin = await makeTenantCtx(db);
    const member = await addMember(admin, "member");
    await expect(
      changeRole(admin, { membershipId: await membershipId(admin, member.userId), role: "ghost" }),
    ).rejects.toMatchObject({ code: "role_not_allowed" });
  });

  it("changeRole waits on the admin-row lock and then rejects the last demotion", async () => {
    const a = await makeTenantCtx(db);
    const b = await addMember(a, "admin");
    const m = schema.memberships;
    const aMembership = await membershipId(a, a.userId);
    const bMembership = await membershipId(a, b.userId);

    let release!: () => void;
    const released = new Promise<void>((r) => (release = r));
    let holderPid!: number;
    let locked!: () => void;
    const holding = new Promise<void>((r) => (locked = r));

    const holder = db.transaction(async (tx) => {
      const [pid] = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
      holderPid = pid!.pid;
      await tx
        .select({ id: m.id })
        .from(m)
        .where(and(eq(m.tenantId, a.tenantId), eq(m.role, "admin")))
        .for("update");
      locked();
      await released;
      await tx.update(m).set({ role: "member" }).where(eq(m.id, aMembership));
    });
    await holding;

    const attempt = changeRole(a, { membershipId: bMembership, role: "member" });
    const settled = attempt.then(
      () => "resolved",
      () => "rejected",
    );
    try {
      // Pin to this test: only a backend blocked by OUR holder counts.
      let blocked = false;
      for (let i = 0; i < 100 && !blocked; i++) {
        const rows = await db.execute<{ pid: number }>(
          sql`select pid from pg_stat_activity where wait_event_type = 'Lock' and ${holderPid} = any(pg_blocking_pids(pid))`,
        );
        blocked = rows.length > 0;
        if (!blocked) await new Promise((r) => setTimeout(r, 50));
      }
      expect(blocked, "changeRole never blocked on the admin-row lock").toBe(true);
      expect(await Promise.race([settled, Promise.resolve("pending")])).toBe("pending");
    } finally {
      release();
      await holder;
    }

    await expect(attempt).rejects.toMatchObject({ code: "last_admin" });
    const admins = (await listMembers(b)).filter((s) => s.role === "admin");
    expect(admins.map((s) => s.userId)).toEqual([b.userId]);
  });

  it("only users with staff.manage may change roles", async () => {
    const admin = await makeTenantCtx(db);
    const member = await addMember(admin, "member");
    await expect(
      changeRole(member, {
        membershipId: await membershipId(admin, admin.userId),
        role: "member",
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("changeRole on an unknown membership is NotFound", async () => {
    const admin = await makeTenantCtx(db);
    await expect(
      changeRole(admin, { membershipId: randomUUID(), role: "member" }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  describe("setMemberDisabled", () => {
    const disable = (ctx: TenantContext, membershipId: string) =>
      setMemberDisabled(ctx, { membershipId, disabled: true });

    async function addSession(userId: string) {
      await db.insert(schema.session).values({
        id: randomUUID(),
        token: randomUUID(),
        userId,
        expiresAt: new Date(Date.now() + 3_600_000),
      });
    }
    const sessionCount = async (userId: string) =>
      (await db.select({ id: schema.session.id }).from(schema.session).where(eq(schema.session.userId, userId)))
        .length;

    it("disable revokes sessions", async () => {
      const admin = await makeTenantCtx(db);
      const member = await addMember(admin, "member");
      await addSession(member.userId);
      await addSession(member.userId);
      await disable(admin, await membershipId(admin, member.userId));
      expect(await sessionCount(member.userId)).toBe(0);
      const row = (await listMembers(admin)).find((m) => m.userId === member.userId);
      expect(row?.disabledAt).toBeInstanceOf(Date);
      const [audited] = await db
        .select({ action: schema.auditEvents.action })
        .from(schema.auditEvents)
        .where(and(eq(schema.auditEvents.tenantId, admin.tenantId), eq(schema.auditEvents.action, "member.disable")));
      expect(audited).toBeDefined();
    });

    it("cannot disable self", async () => {
      const admin = await makeTenantCtx(db);
      await addMember(admin, "admin");
      await expect(disable(admin, await membershipId(admin, admin.userId))).rejects.toMatchObject({
        code: "cannot_disable_self",
      });
    });

    it("cannot disable the last active admin", async () => {
      const a = await makeTenantCtx(db);
      const b = await addMember(a, "admin");
      await disable(b, await membershipId(a, a.userId));
      // `a` is a stale context here (its membership is already disabled); b is the last active admin.
      await expect(disable(a, await membershipId(a, b.userId))).rejects.toMatchObject({
        code: "last_admin",
      });
      expect((await listMembers(b)).find((m) => m.userId === b.userId)?.disabledAt).toBeNull();
    });

    it("a staff.manage member cannot disable or enable an admin", async () => {
      const admin = await makeTenantCtx(db, STAFF_MANAGER_POLICY);
      const manager = await addMember(admin, "member");
      const second = await addMember(admin, "admin");
      const secondId = await membershipId(admin, second.userId);
      await expect(disable(manager, secondId)).rejects.toBeInstanceOf(ForbiddenError);
      await disable(admin, secondId);
      await expect(
        setMemberDisabled(manager, { membershipId: secondId, disabled: false }),
      ).rejects.toBeInstanceOf(ForbiddenError);
      const peer = await addMember(admin, "member");
      const peerId = await membershipId(admin, peer.userId);
      await disable(manager, peerId);
      await setMemberDisabled(manager, { membershipId: peerId, disabled: false });
    });

    it("concurrent removal of the last two admins leaves one", async () => {
      const a = await makeTenantCtx(db);
      const b = await addMember(a, "admin");
      const aId = await membershipId(a, a.userId);
      const bId = await membershipId(a, b.userId);
      const results = await Promise.allSettled([
        disable(b, aId),
        changeRole(a, { membershipId: bId, role: "member" }),
      ]);
      const rejected = results.filter((r) => r.status === "rejected");
      expect(rejected).toHaveLength(1);
      expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({ code: "last_admin" });
      const active = (await listMembers(a)).filter((m) => m.role === "admin" && !m.disabledAt);
      expect(active).toHaveLength(1);
    });

    it("disabled member gets no_membership from resolveContext for that tenant", async () => {
      const admin = await makeTenantCtx(db);
      const member = await addMember(admin, "member");
      const ref = { id: randomUUID(), userId: member.userId, activeTenantId: admin.tenantId };
      await expect(resolveContext(db, admin.policy, ref)).resolves.toMatchObject({ role: "member" });
      await disable(admin, await membershipId(admin, member.userId));
      await expect(resolveContext(db, admin.policy, ref)).rejects.toMatchObject({
        message: "no_membership",
      });
    });

    it("enable restores access", async () => {
      const admin = await makeTenantCtx(db);
      const member = await addMember(admin, "member");
      const id = await membershipId(admin, member.userId);
      const ref = { id: randomUUID(), userId: member.userId, activeTenantId: admin.tenantId };
      await disable(admin, id);
      await setMemberDisabled(admin, { membershipId: id, disabled: false });
      await expect(resolveContext(db, admin.policy, ref)).resolves.toMatchObject({ role: "member" });
      const row = (await listMembers(admin)).find((m) => m.userId === member.userId);
      expect(row?.disabledAt).toBeNull();
      const [m] = await db
        .select({ by: schema.memberships.disabledBy })
        .from(schema.memberships)
        .where(eq(schema.memberships.id, id));
      expect(m?.by).toBeNull();
    });

    it("a membership of another tenant is NotFound for disable and enable", async () => {
      const admin = await makeTenantCtx(db);
      const other = await makeTenantCtx(db);
      const foreign = await membershipId(other, other.userId);
      await expect(disable(admin, foreign)).rejects.toBeInstanceOf(NotFoundError);
      await expect(
        setMemberDisabled(admin, { membershipId: foreign, disabled: false }),
      ).rejects.toBeInstanceOf(NotFoundError);
    });

    it("disabling an already-disabled member is NotFound", async () => {
      const admin = await makeTenantCtx(db);
      const member = await addMember(admin, "member");
      const id = await membershipId(admin, member.userId);
      await disable(admin, id);
      await expect(disable(admin, id)).rejects.toBeInstanceOf(NotFoundError);
    });

    it("disabling expires the member's unused invites in this tenant only", async () => {
      const admin = await makeTenantCtx(db);
      const other = await makeTenantCtx(db);
      const member = await addMember(admin, "admin");
      const future = new Date(Date.now() + 86_400_000);
      const mk = (tenantId: string, over: Partial<typeof schema.invites.$inferInsert> = {}) =>
        db
          .insert(schema.invites)
          .values({
            tenantId,
            email: `${randomUUID()}@example.test`,
            role: "member",
            tokenHash: randomUUID(),
            expiresAt: future,
            createdBy: member.userId,
            ...over,
          })
          .returning({ id: schema.invites.id })
          .then((r) => r[0]!.id);
      const open = await mk(admin.tenantId);
      const used = await mk(admin.tenantId, { usedAt: new Date() });
      const foreign = await mk(other.tenantId);
      await disable(admin, await membershipId(admin, member.userId));
      const expiry = async (id: string) =>
        (await db.select({ e: schema.invites.expiresAt }).from(schema.invites).where(eq(schema.invites.id, id)))[0]!.e;
      expect((await expiry(open)).getTime()).toBeLessThanOrEqual(Date.now());
      expect((await expiry(used)).getTime()).toBe(future.getTime());
      expect((await expiry(foreign)).getTime()).toBe(future.getTime());
    });
  });

  it("isMember reflects active membership only", async () => {
    const admin = await makeTenantCtx(db);
    const stranger = await makeUser(db);
    expect(await isMember(db, admin.tenantId, admin.userId)).toBe(true);
    expect(await isMember(db, admin.tenantId, stranger.id)).toBe(false);
    await db
      .update(schema.memberships)
      .set({ disabledAt: sql`now()` })
      .where(eq(schema.memberships.userId, admin.userId));
    expect(await isMember(db, admin.tenantId, admin.userId)).toBe(false);
  });
});
