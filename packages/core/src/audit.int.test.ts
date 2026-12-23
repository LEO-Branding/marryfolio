import { randomUUID } from "node:crypto";
import { createAuth, type Auth } from "@app/auth";
import { eq, schema } from "@app/db";
import { afterAll, describe, expect, it } from "vitest";
import { audit, listAudit, listAuditActors } from "./audit.js";
import { coreModule } from "./core-module.js";
import { ForbiddenError } from "./errors.js";
import { updateSettings } from "./settings.js";
import { acceptInvite, createInvite } from "./tenancy/invites.js";
import { changeRole, listMembers, updateTenantProfile } from "./tenancy/tenants.js";
import { addMember, closeTestDb, makeTenantCtx, testDb } from "./test/db.js";

const db = testDb();
afterAll(closeTestDb);

const auth: Auth = createAuth({ db, secret: "x".repeat(32), baseURL: "http://localhost:3000" });

const eventsOf = (tenantId: string) =>
  db.select().from(schema.auditEvents).where(eq(schema.auditEvents.tenantId, tenantId));

describe("audit", () => {
  it("changeRole writes member.role with from/to roles", async () => {
    const admin = await makeTenantCtx(db);
    const member = await addMember(admin, "member");
    const m = (await listMembers(admin)).find((x) => x.userId === member.userId)!;
    await changeRole(admin, { membershipId: m.membershipId, role: "admin" });
    const rows = await eventsOf(admin.tenantId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: "member.role",
      actorUserId: admin.userId,
      targetType: "membership",
      targetId: m.membershipId,
      summary: { from: "member", to: "admin" },
    });
  });

  it("invite create and accept write audit rows", async () => {
    const admin = await makeTenantCtx(db);
    const addr = `${randomUUID()}@example.test`;
    const { token, inviteId } = await createInvite(admin, { email: addr, role: "member" });
    const { userId } = await acceptInvite(db, auth, { token, name: "N", password: "password-123" });
    const rows = await eventsOf(admin.tenantId);
    const byAction = Object.fromEntries(rows.map((r) => [r.action, r]));
    expect(rows).toHaveLength(2);
    expect(byAction["invite.create"]).toMatchObject({
      actorUserId: admin.userId,
      targetType: "invite",
      targetId: inviteId,
    });
    expect(byAction["invite.accept"]).toMatchObject({
      actorUserId: userId,
      targetType: "invite",
      targetId: inviteId,
      summary: { role: "member" },
    });
    expect(JSON.stringify(rows)).not.toContain(token);
  });

  it("audit row rolls back with the change", async () => {
    const ctx = await makeTenantCtx(db);
    await db
      .transaction(async (tx) => {
        await audit(tx, { tenantId: ctx.tenantId, userId: ctx.userId }, { action: "x.test" });
        throw new Error("boom");
      })
      .catch(() => undefined);
    expect(await eventsOf(ctx.tenantId)).toHaveLength(0);
  });

  it("settings.update summary lists key names, not values", async () => {
    const ctx = await makeTenantCtx(db);
    await updateSettings(ctx, coreModule, { mailFromName: "Secret Sender Name" });
    const rows = await eventsOf(ctx.tenantId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: "settings.update",
      summary: { module: "core", keys: ["mailFromName"] },
    });
    expect(JSON.stringify(rows[0]?.summary)).not.toContain("Secret Sender Name");
  });

  it("tenant profile update writes tenant.profile", async () => {
    const ctx = await makeTenantCtx(db);
    await updateTenantProfile(ctx, { name: "Renamed", timezone: "UTC" });
    const rows = await eventsOf(ctx.tenantId);
    expect(rows.map((r) => r.action)).toEqual(["tenant.profile"]);
  });

  it("listAudit filters by action and date in tenant timezone", async () => {
    const ctx = await makeTenantCtx(db); // Asia/Ho_Chi_Minh, UTC+7
    const at = (iso: string, action: string) => ({
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      action,
      createdAt: new Date(iso),
    });
    await db.insert(schema.auditEvents).values([
      at("2026-03-10T16:30:00Z", "a.one"), // 10/03 23:30 local
      at("2026-03-10T17:30:00Z", "a.two"), // 11/03 00:30 local
      at("2026-03-11T16:59:00Z", "a.three"), // 11/03 23:59 local
      at("2026-03-11T17:00:00Z", "a.four"), // 12/03 00:00 local
    ]);
    const day = await listAudit(ctx, { from: "2026-03-11", to: "2026-03-11", page: 1 });
    expect(day.rows.map((r) => r.action)).toEqual(["a.three", "a.two"]);
    const from = await listAudit(ctx, { from: "2026-03-11", page: 1 });
    expect(from.rows.map((r) => r.action)).toEqual(["a.four", "a.three", "a.two"]);
    const to = await listAudit(ctx, { to: "2026-03-10", page: 1 });
    expect(to.rows.map((r) => r.action)).toEqual(["a.one"]);
    const byAction = await listAudit(ctx, { action: "a.four", page: 1 });
    expect(byAction.rows).toHaveLength(1);
    expect(byAction.rows[0]?.actorName).toBe("admin user");
  });

  it("listAudit pages 50 rows newest first", async () => {
    const ctx = await makeTenantCtx(db);
    await db.insert(schema.auditEvents).values(
      Array.from({ length: 51 }, (_, i) => ({
        tenantId: ctx.tenantId,
        action: "p.row",
        createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)),
      })),
    );
    const p1 = await listAudit(ctx, { page: 1 });
    expect(p1.rows).toHaveLength(50);
    expect(p1.hasNext).toBe(true);
    const p2 = await listAudit(ctx, { page: 2 });
    expect(p2.rows).toHaveLength(1);
    expect(p2.hasNext).toBe(false);
  });

  it("listAudit bounds an absurd page number", async () => {
    const ctx = await makeTenantCtx(db);
    for (const page of [1e20, Infinity, Number.NaN]) {
      await expect(listAudit(ctx, { page })).resolves.toMatchObject({ hasNext: false });
    }
    expect((await listAudit(ctx, { page: 1e20 })).rows).toEqual([]);
  });

  it("listAudit is tenant-isolated", async () => {
    const a = await makeTenantCtx(db);
    const b = await makeTenantCtx(db);
    await db.insert(schema.auditEvents).values({ tenantId: a.tenantId, action: "iso.a" });
    await db.insert(schema.auditEvents).values({ tenantId: b.tenantId, action: "iso.b" });
    expect((await listAudit(a, { page: 1 })).rows.map((r) => r.action)).toEqual(["iso.a"]);
    expect((await listAudit(b, { page: 1 })).rows.map((r) => r.action)).toEqual(["iso.b"]);
  });

  it("listAuditActors returns only this tenant's distinct actors", async () => {
    const a = await makeTenantCtx(db);
    const b = await makeTenantCtx(db);
    await db.insert(schema.auditEvents).values([
      { tenantId: a.tenantId, actorUserId: a.userId, action: "x" },
      { tenantId: a.tenantId, actorUserId: a.userId, action: "y" },
      { tenantId: a.tenantId, action: "system" },
      { tenantId: b.tenantId, actorUserId: b.userId, action: "z" },
    ]);
    expect(await listAuditActors(a)).toEqual([{ userId: a.userId, name: "admin user" }]);
  });

  it("member without audit.read is forbidden", async () => {
    const admin = await makeTenantCtx(db);
    const member = await addMember(admin, "member");
    await expect(listAudit(member, { page: 1 })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(listAuditActors(member)).rejects.toBeInstanceOf(ForbiddenError);
  });
});
