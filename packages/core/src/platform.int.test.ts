import { randomUUID } from "node:crypto";
import { createAuth, createUserWithPassword } from "@app/auth";
import { eq, schema } from "@app/db";
import { afterAll, describe, expect, it } from "vitest";
import { coreModule } from "./core-module.js";
import { ForbiddenError, InvalidStateError, NotFoundError, ValidationError } from "./errors.js";
import { createMailTemplates } from "./mail/templates.js";
import {
  asPlatformActor,
  banUser,
  createTenantWithAdmin,
  findUsers,
  liftTenantSuspension,
  listTenants,
  reissueTenantAdminInvite,
  renameTenant,
  suspendTenant,
  unbanUser,
} from "./platform.js";
import { acceptInvite, acceptInviteAsExisting, createInvite, peekInvite } from "./tenancy/invites.js";
import { addMember, closeTestDb, ctxAs, makeTenantCtx, makeUser, testDb } from "./test/db.js";

const db = testDb();
afterAll(closeTestDb);

const auth = createAuth({
  db,
  secret: "x".repeat(32),
  baseURL: "http://localhost:3000",
});
const PASSWORD = "password-123";
const templates = createMailTemplates(coreModule.mailTemplates ?? [], { appName: "Test App" });

async function makeAdmin() {
  const u = await makeUser(db, "Platform Admin");
  await db.update(schema.user).set({ role: "admin" }).where(eq(schema.user.id, u.id));
  return { ...u, actor: await asPlatformActor(db, u.id) };
}

async function signedUp(prefix = "plat") {
  const email = `${prefix}-${randomUUID()}@example.test`;
  const { userId } = await createUserWithPassword(auth, { email, password: PASSWORD, name: "U" });
  return { email, userId };
}

describe("asPlatformActor", () => {
  it("non-admin actor is refused", async () => {
    const u = await makeUser(db);
    const err = await asPlatformActor(db, u.id).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ForbiddenError);
    expect((err as ForbiddenError).code).toBe("not_platform_admin");
  });

  it("unknown user id is refused", async () => {
    await expect(asPlatformActor(db, randomUUID())).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("banned admin actor is refused", async () => {
    const a = await makeAdmin();
    await db.update(schema.user).set({ banned: true }).where(eq(schema.user.id, a.id));
    await expect(asPlatformActor(db, a.id)).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("ban", () => {
  it("ban expires the user's open invites in every tenant and leaves other users' invites", async () => {
    const admin = await makeAdmin();
    const a = await makeTenantCtx(db);
    const b = await makeTenantCtx(db);
    const target = await addMember(a, "admin");
    await db.insert(schema.memberships).values({ tenantId: b.tenantId, userId: target.userId, role: "admin" });
    const mail = () => `inv-${randomUUID()}@example.test`;
    const inA = await createInvite(target, { email: mail(), role: "member" });
    const inB = await createInvite(ctxAs(b, target.userId, "admin"), { email: mail(), role: "member" });
    const others = await createInvite(a, { email: mail(), role: "member" });

    await banUser(admin.actor, { userId: target.userId, reason: "abuse" });

    for (const t of [inA.token, inB.token]) {
      const err = await peekInvite(db, t).catch((e: unknown) => e);
      expect((err as InvalidStateError).code).toBe("invite_expired");
    }
    expect(await peekInvite(db, others.token)).toMatchObject({ role: "member" });
  });

  it("ban deletes sessions and sign-in is refused", async () => {
    const admin = await makeAdmin();
    const { email, userId } = await signedUp();
    await auth.api.signInEmail({ body: { email, password: PASSWORD } });
    const before = await db.select().from(schema.session).where(eq(schema.session.userId, userId));
    expect(before.length).toBeGreaterThan(0);

    await banUser(admin.actor, { userId, reason: "abuse" });

    expect(await db.select().from(schema.session).where(eq(schema.session.userId, userId))).toEqual(
      [],
    );
    await expect(auth.api.signInEmail({ body: { email, password: PASSWORD } })).rejects.toThrow();
    const [row] = await db.select().from(schema.user).where(eq(schema.user.id, userId));
    expect(row).toMatchObject({ banned: true, banReason: "abuse" });
    const [ev] = await db
      .select()
      .from(schema.auditEvents)
      .where(eq(schema.auditEvents.targetId, userId));
    expect(ev).toMatchObject({
      action: "user.ban",
      tenantId: null,
      actorUserId: admin.id,
      targetType: "user",
    });

    await unbanUser(admin.actor, { userId, reason: "appeal accepted" });
    await expect(auth.api.signInEmail({ body: { email, password: PASSWORD } })).resolves.toBeTruthy();
    const actions = (
      await db.select().from(schema.auditEvents).where(eq(schema.auditEvents.targetId, userId))
    ).map((r) => r.action);
    expect(actions.sort()).toEqual(["user.ban", "user.unban"]);
  });

  it("cannot ban self", async () => {
    const admin = await makeAdmin();
    const err = await banUser(admin.actor, { userId: admin.id, reason: "x" }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(InvalidStateError);
    expect((err as InvalidStateError).code).toBe("cannot_ban_self");
  });

  it("ban and unban require a reason", async () => {
    const admin = await makeAdmin();
    const target = await makeUser(db);
    await expect(banUser(admin.actor, { userId: target.id, reason: "  " })).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(
      unbanUser(admin.actor, { userId: target.id, reason: "" }),
    ).rejects.toBeInstanceOf(ValidationError);
    const [row] = await db.select().from(schema.user).where(eq(schema.user.id, target.id));
    expect(row?.banned).toBe(false);
  });

  it("revoked admin cannot ban through a stale actor", async () => {
    const admin = await makeAdmin();
    const target = await makeUser(db);
    await db.update(schema.user).set({ role: "user" }).where(eq(schema.user.id, admin.id));
    await expect(banUser(admin.actor, { userId: target.id, reason: "x" })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });
});

describe("tenants", () => {
  it("createTenantWithAdmin creates tenant + admin invite + audit", async () => {
    const admin = await makeAdmin();
    const slug = `new-${randomUUID().slice(0, 8)}`;
    const res = await createTenantWithAdmin(admin.actor, {
      name: "New Co",
      slug,
      timezone: "UTC",
      adminEmail: "First.Admin@Example.test",
      mail: {
        templates,
        baseUrl: "https://app.example.test",
        mailDomain: "mail.example.test",
        roleLabel: "管理者",
        locale: "ja",
      },
    });
    const [tenant] = await db.select().from(schema.tenants).where(eq(schema.tenants.slug, slug));
    expect(tenant).toMatchObject({ id: res.tenantId, name: "New Co", timezone: "UTC" });
    const [invite] = await db
      .select()
      .from(schema.invites)
      .where(eq(schema.invites.tenantId, res.tenantId));
    expect(invite).toMatchObject({ id: res.inviteId, role: "admin", email: "first.admin@example.test" });
    expect(res.inviteToken.length).toBeGreaterThan(20);
    expect(res.mailId).not.toBeNull();
    const [mail] = await db
      .select()
      .from(schema.emailOutbox)
      .where(eq(schema.emailOutbox.tenantId, res.tenantId));
    expect(mail).toMatchObject({ id: res.mailId, kind: "core.invite", status: "queued" });
    // The platform admin creating the tenant chose ja: the first admin's invite reads in Japanese.
    expect(mail?.subject).toBe("New Coへの招待");
    expect(mail?.bodyText).toContain("管理者として招待されました");
    const events = await db
      .select()
      .from(schema.auditEvents)
      .where(eq(schema.auditEvents.tenantId, res.tenantId));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      action: "tenant.create",
      actorUserId: admin.id,
      targetId: res.tenantId,
    });
    expect(JSON.stringify(events[0]?.summary)).not.toContain(res.inviteToken);
    expect((await listTenants(admin.actor)).find((t) => t.id === res.tenantId)).toMatchObject({
      slug,
      memberCount: 0,
    });
  });

  it("createTenantWithAdmin without mail options queues no mail; duplicate slug is refused", async () => {
    const admin = await makeAdmin();
    const slug = `new-${randomUUID().slice(0, 8)}`;
    const input = { name: "A", slug, timezone: "UTC", adminEmail: "a@example.test" };
    const res = await createTenantWithAdmin(admin.actor, input);
    expect(res.mailId).toBeNull();
    const err = await createTenantWithAdmin(admin.actor, input).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InvalidStateError);
    expect((err as InvalidStateError).code).toBe("slug_taken");
  });

  it("a mail failure does not abort tenant creation", async () => {
    const admin = await makeAdmin();
    const slug = `new-${randomUUID().slice(0, 8)}`;
    const broken = { send: () => Promise.reject(new Error("render failed")) } as unknown as typeof templates;
    const res = await createTenantWithAdmin(admin.actor, {
      name: "B",
      slug,
      timezone: "UTC",
      adminEmail: "b@example.test",
      mail: { templates: broken, baseUrl: "https://x.test", mailDomain: "m.x.test", roleLabel: "Admin", locale: "vi" },
    });
    expect(res.mailId).toBeNull();
    expect(res.mailError).toBeInstanceOf(Error);
    expect(await db.select().from(schema.tenants).where(eq(schema.tenants.id, res.tenantId))).toHaveLength(1);
  });

  it("renameTenant renames and writes tenant.rename", async () => {
    const admin = await makeAdmin();
    const ctx = await makeTenantCtx(db);
    await renameTenant(admin.actor, ctx.tenantId, "Renamed Co");
    const [t] = await db.select().from(schema.tenants).where(eq(schema.tenants.id, ctx.tenantId));
    expect(t?.name).toBe("Renamed Co");
    const [ev] = await db
      .select()
      .from(schema.auditEvents)
      .where(eq(schema.auditEvents.tenantId, ctx.tenantId));
    expect(ev).toMatchObject({ action: "tenant.rename", actorUserId: admin.id });
    expect(ev?.summary).toMatchObject({ to: "Renamed Co" });
    await expect(renameTenant(admin.actor, ctx.tenantId, " ")).rejects.toBeInstanceOf(
      ValidationError,
    );
  });
});

describe("reissueTenantAdminInvite", () => {
  async function newTenant(admin: Awaited<ReturnType<typeof makeAdmin>>) {
    const slug = `re-${randomUUID().slice(0, 8)}`;
    return createTenantWithAdmin(admin.actor, {
      name: "Re Co",
      slug,
      timezone: "UTC",
      adminEmail: "Owner@Example.test",
    });
  }

  it("issues a fresh link to the same email and the previous link stops working", async () => {
    const admin = await makeAdmin();
    const created = await newTenant(admin);
    const res = await reissueTenantAdminInvite(admin.actor, { tenantId: created.tenantId });
    expect(res.email).toBe("owner@example.test");
    expect(res.token).not.toBe(created.inviteToken);
    await expect(peekInvite(db, res.token)).resolves.toMatchObject({ email: "owner@example.test", role: "admin" });
    const old = await peekInvite(db, created.inviteToken).catch((e: unknown) => e);
    expect(old).toBeInstanceOf(InvalidStateError);
    expect((old as InvalidStateError).code).toBe("invite_expired");
    const events = await db
      .select()
      .from(schema.auditEvents)
      .where(eq(schema.auditEvents.tenantId, created.tenantId));
    const ev = events.find((e) => e.action === "tenant.reinvite");
    expect(ev).toMatchObject({ actorUserId: admin.id, targetId: created.tenantId });
    expect(JSON.stringify(ev?.summary)).not.toContain(res.token);
  });

  it("queues the invite mail in the given locale when mail options are passed", async () => {
    const admin = await makeAdmin();
    const created = await newTenant(admin);
    await reissueTenantAdminInvite(admin.actor, {
      tenantId: created.tenantId,
      mail: { templates, baseUrl: "https://app.example.test", mailDomain: "mail.example.test", roleLabel: "管理者", locale: "ja" },
    });
    const mails = await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.tenantId, created.tenantId));
    expect(mails).toHaveLength(1);
    expect(mails[0]?.bodyText).toContain("管理者として招待されました");
  });

  it("is refused once the tenant has an admin", async () => {
    const admin = await makeAdmin();
    const created = await newTenant(admin);
    await db.insert(schema.memberships).values({
      tenantId: created.tenantId,
      userId: (await makeUser(db)).id,
      role: "admin",
    });
    const err = await reissueTenantAdminInvite(admin.actor, { tenantId: created.tenantId }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InvalidStateError);
    expect((err as InvalidStateError).code).toBe("tenant_has_admin");
  });

  it("is NotFound when the tenant has no bootstrap invite to take the email from", async () => {
    const admin = await makeAdmin();
    const ctx = await makeTenantCtx(db);
    const err = await reissueTenantAdminInvite(admin.actor, { tenantId: ctx.tenantId }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NotFoundError);
  });

  it("refuses a user who lost platform admin since the actor was built", async () => {
    const admin = await makeAdmin();
    const created = await newTenant(admin);
    await db.update(schema.user).set({ role: "user" }).where(eq(schema.user.id, admin.id));
    const err = await reissueTenantAdminInvite(admin.actor, { tenantId: created.tenantId }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ForbiddenError);
    expect((err as ForbiddenError).code).toBe("not_platform_admin");
  });
});

describe("findUsers", () => {
  it("findUsers escapes like wildcards and backslash", async () => {
    const admin = await makeAdmin();
    const tag = randomUUID().slice(0, 8);
    const plain = `ab${tag}@example.test`;
    const underscore = `a_${tag}@example.test`;
    const percent = `p%${tag}@example.test`;
    const backslash = `b\\${tag}@example.test`;
    for (const email of [plain, underscore, percent, backslash]) {
      await db
        .insert(schema.user)
        .values({ id: randomUUID(), name: "N", email, emailVerified: false });
    }
    const emails = async (q: string) => (await findUsers(admin.actor, q)).map((u) => u.email);
    // "_" must not match any char: "a_<tag>" must not find "ab<tag>".
    expect(await emails(`a_${tag}`)).toEqual([underscore]);
    expect(await emails(`%${tag}`)).toEqual([percent]);
    expect(await emails(`\\${tag}`)).toEqual([backslash]);
    expect((await emails(`AB${tag}`))).toEqual([plain]);
    expect(await emails("%")).not.toContain(plain);
  });

  it("returns memberships with tenant and disabled state, capped at 50 rows", async () => {
    const admin = await makeAdmin();
    const ctx = await makeTenantCtx(db, undefined, "member");
    await db
      .update(schema.memberships)
      .set({ disabledAt: new Date() })
      .where(eq(schema.memberships.userId, ctx.userId));
    const [u] = await db.select().from(schema.user).where(eq(schema.user.id, ctx.userId));
    const [found] = await findUsers(admin.actor, u!.email);
    expect(found).toMatchObject({ id: ctx.userId, role: "user", banned: false });
    expect(found?.memberships).toEqual([
      { tenantName: expect.stringContaining("Tenant"), role: "member", disabled: true },
    ]);

    const tag = randomUUID().slice(0, 8);
    await db.insert(schema.user).values(
      Array.from({ length: 55 }, (_, i) => ({
        id: randomUUID(),
        name: "Bulk",
        email: `bulk${i}-${tag}@example.test`,
        emailVerified: false,
      })),
    );
    expect(await findUsers(admin.actor, tag)).toHaveLength(50);
  });
});

describe("better-auth admin endpoints", () => {
  // Every path the admin plugin registers (better-auth 1.7.x routes.mjs); the app calls core instead.
  const PATHS = [
    "ban-user",
    "create-user",
    "get-user",
    "has-permission",
    "impersonate-user",
    "list-user-sessions",
    "list-users",
    "remove-user",
    "revoke-user-session",
    "revoke-user-sessions",
    "set-role",
    "set-user-password",
    "stop-impersonating",
    "unban-user",
    "update-user",
  ];

  it("admin plugin endpoints are disabled", async () => {
    for (const p of PATHS) {
      for (const method of ["POST", "GET"]) {
        const res = await auth.handler(
          new Request(`http://localhost:3000/api/auth/admin/${p}`, { method }),
        );
        expect(res.status, `${method} /admin/${p}`).toBe(404);
      }
    }
  });
});

describe("suspend a workspace", () => {
  const listed = async (actor: Awaited<ReturnType<typeof makeAdmin>>["actor"], id: string) =>
    (await listTenants(actor)).find((t) => t.id === id);

  it("marks the workspace, lifts it again, and audits both as platform events", async () => {
    const admin = await makeAdmin();
    const a = await makeTenantCtx(db);
    expect((await listed(admin.actor, a.tenantId))?.suspendedAt).toBeNull();

    await suspendTenant(admin.actor, { tenantId: a.tenantId, reason: "  phishing page  " });
    expect((await listed(admin.actor, a.tenantId))?.suspendedAt).toBeInstanceOf(Date);
    const [row] = await db.select().from(schema.tenants).where(eq(schema.tenants.id, a.tenantId));
    expect(row!.suspendedReason).toBe("phishing page");

    await liftTenantSuspension(admin.actor, a.tenantId);
    const [after] = await db.select().from(schema.tenants).where(eq(schema.tenants.id, a.tenantId));
    expect(after).toMatchObject({ suspendedAt: null, suspendedReason: null });

    const events = await db.select().from(schema.auditEvents).where(eq(schema.auditEvents.targetId, a.tenantId));
    expect(events.map((e) => e.action).sort()).toEqual(["tenant.suspend", "tenant.unsuspend"]);
    for (const e of events) expect(e).toMatchObject({ tenantId: null, actorUserId: admin.id, targetType: "tenant" });
  });

  it("refuses an empty or over-long reason, an unknown workspace and a non-admin actor", async () => {
    const admin = await makeAdmin();
    const a = await makeTenantCtx(db);
    for (const reason of ["   ", "x".repeat(501)]) {
      await expect(suspendTenant(admin.actor, { tenantId: a.tenantId, reason })).rejects.toBeInstanceOf(
        ValidationError,
      );
    }
    await expect(suspendTenant(admin.actor, { tenantId: randomUUID(), reason: "x" })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(liftTenantSuspension(admin.actor, randomUUID())).rejects.toBeInstanceOf(NotFoundError);

    // The actor is checked against the database on every call, not only when it is built.
    await db.update(schema.user).set({ role: "user" }).where(eq(schema.user.id, admin.id));
    await expect(suspendTenant(admin.actor, { tenantId: a.tenantId, reason: "x" })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(liftTenantSuspension(admin.actor, a.tenantId)).rejects.toBeInstanceOf(ForbiddenError);
    const [row] = await db.select().from(schema.tenants).where(eq(schema.tenants.id, a.tenantId));
    expect(row!.suspendedAt).toBeNull();
  });

  it("makes its open invites read as invalid, creates no user, and leaves them usable after lifting", async () => {
    const admin = await makeAdmin();
    const a = await makeTenantCtx(db);
    const fresh = `sus-${randomUUID()}@example.test`;
    const forNew = await createInvite(a, { email: fresh, role: "member" });
    const existing = await signedUp("sus");
    const forExisting = await createInvite(a, { email: existing.email, role: "member" });
    await suspendTenant(admin.actor, { tenantId: a.tenantId, reason: "abuse" });

    const invalid = { code: "invite_invalid" };
    await expect(peekInvite(db, forNew.token)).rejects.toMatchObject(invalid);
    await expect(
      acceptInvite(db, auth, { token: forNew.token, name: "New", password: PASSWORD }),
    ).rejects.toMatchObject(invalid);
    await expect(
      acceptInviteAsExisting(db, { token: forExisting.token, userId: existing.userId }),
    ).rejects.toMatchObject(invalid);
    expect(await db.select().from(schema.user).where(eq(schema.user.email, fresh))).toEqual([]);

    await liftTenantSuspension(admin.actor, a.tenantId);
    await expect(
      acceptInvite(db, auth, { token: forNew.token, name: "New", password: PASSWORD }),
    ).resolves.toMatchObject({ tenantId: a.tenantId });
    await expect(
      acceptInviteAsExisting(db, { token: forExisting.token, userId: existing.userId }),
    ).resolves.toMatchObject({ tenantId: a.tenantId });
  });
});
