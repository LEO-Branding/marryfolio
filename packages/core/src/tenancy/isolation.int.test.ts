import { afterAll, describe, expect, it } from "vitest";
import { NotFoundError } from "../errors.js";
import { addMember, closeTestDb, makeTenantCtx, testDb } from "../test/db.js";
import { changeRole, getTenant, listMembers } from "./tenants.js";

const db = testDb();
afterAll(closeTestDb);

describe("tenant isolation", () => {
  it("tenant A context sees only its own tenant and members", async () => {
    const a = await makeTenantCtx(db);
    const b = await makeTenantCtx(db);
    expect((await getTenant(a)).id).toBe(a.tenantId);
    expect((await getTenant(b)).id).toBe(b.tenantId);
    expect((await listMembers(a)).map((s) => s.userId)).toEqual([a.userId]);
  });

  it("changeRole cannot touch a member of another tenant", async () => {
    const a = await makeTenantCtx(db);
    const b = await makeTenantCtx(db);
    const bMember = await addMember(b, "member");
    const target = (await listMembers(b)).find((s) => s.userId === bMember.userId)!;
    await expect(
      changeRole(a, { membershipId: target.membershipId, role: "admin" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect((await listMembers(b)).find((s) => s.userId === bMember.userId)?.role).toBe("member");
  });
});
