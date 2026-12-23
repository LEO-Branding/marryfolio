import { beforeEach, describe, expect, it, vi } from "vitest";

const getSession = vi.fn();
const resolve = vi.fn();
const tenants = vi.fn();
const redirectTo = vi.fn((to: string): never => {
  throw new Error(`REDIRECT:${to}`);
});

vi.mock("server-only", () => ({}));
vi.mock("react", () => ({ cache: <T,>(fn: T) => fn }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => redirectTo(to) }));
const { deleteWhere, fakeDb } = vi.hoisted(() => {
  const deleteWhere = vi.fn(async () => undefined);
  return { deleteWhere, fakeDb: { tag: "db", delete: () => ({ where: deleteWhere }) } };
});
vi.mock("@/lib/server", () => ({
  db: fakeDb,
  auth: { api: { getSession: () => getSession() } },
}));
vi.mock("@app/core", async (orig) => ({
  ...(await orig<typeof import("@app/core")>()),
  resolveContext: (...a: unknown[]) => resolve(...a),
  listMyTenants: (...a: unknown[]) => tenants(...a),
}));

import { entitlements } from "@app/app-config";
import { ForbiddenError } from "@app/core";
import { getContext } from "./context";

const session = (role = "user") => ({
  session: { id: "s1", activeTenantId: "t1" },
  user: { id: "u1", name: "An", email: "an@example.test", role },
});

beforeEach(() => {
  getSession.mockReset();
  resolve.mockReset();
  tenants.mockReset();
  redirectTo.mockClear();
  deleteWhere.mockClear();
});

describe("getContext", () => {
  it("redirects to /login without a session", async () => {
    getSession.mockResolvedValue(null);
    await expect(getContext()).rejects.toThrow("REDIRECT:/login");
  });

  it("deletes the session and redirects to /login for a banned user", async () => {
    getSession.mockResolvedValue({ ...session(), user: { ...session().user, banned: true } });
    await expect(getContext()).rejects.toThrow("REDIRECT:/login");
    expect(deleteWhere).toHaveBeenCalledTimes(1);
    expect(resolve).not.toHaveBeenCalled();
  });

  it("builds the SessionRef from the validated session and adds user, tenants and admin flag", async () => {
    getSession.mockResolvedValue(session("admin"));
    resolve.mockResolvedValue({ tenantId: "t1", userId: "u1", role: "admin", timezone: "UTC" });
    tenants.mockResolvedValue([{ tenantId: "t1", name: "Acme" }]);
    const ctx = await getContext();
    expect(resolve).toHaveBeenCalledWith(
      fakeDb,
      expect.anything(),
      { id: "s1", userId: "u1", activeTenantId: "t1" },
      entitlements,
    );
    expect(tenants).toHaveBeenCalledWith(fakeDb, "u1");
    expect(ctx).toMatchObject({
      userName: "An",
      userEmail: "an@example.test",
      tenants: [{ tenantId: "t1", name: "Acme" }],
      isPlatformAdmin: true,
    });
  });

  it("passes a null active tenant through and is not platform admin for role user", async () => {
    getSession.mockResolvedValue({ ...session(), session: { id: "s1", activeTenantId: undefined } });
    resolve.mockResolvedValue({ tenantId: "t9", userId: "u1", role: "member", timezone: "UTC" });
    tenants.mockResolvedValue([]);
    const ctx = await getContext();
    expect(resolve.mock.calls[0]![2]).toEqual({ id: "s1", userId: "u1", activeTenantId: null });
    expect(ctx.isPlatformAdmin).toBe(false);
  });

  it.each(["no_membership", "unknown_role"])("redirects to /no-access on %s", async (code) => {
    getSession.mockResolvedValue(session());
    resolve.mockRejectedValue(new ForbiddenError(code));
    await expect(getContext()).rejects.toThrow("REDIRECT:/no-access");
  });

  it("lets every other error propagate", async () => {
    getSession.mockResolvedValue(session());
    const boom = new ForbiddenError("forbidden");
    resolve.mockRejectedValue(boom);
    await expect(getContext()).rejects.toBe(boom);
    resolve.mockRejectedValue(new Error("db down"));
    await expect(getContext()).rejects.toThrow("db down");
  });
});
