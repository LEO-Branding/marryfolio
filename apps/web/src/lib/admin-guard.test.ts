import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const getSession = vi.fn();
vi.mock("@/lib/server", () => ({ auth: { api: { getSession: (...a: unknown[]) => getSession(...a) } } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/context", () => ({
  getContext: () => {
    throw new Error("requirePlatformAdmin must not resolve a tenant");
  },
}));

import { requirePlatformAdmin } from "./admin-guard";

beforeEach(() => getSession.mockReset());

describe("requirePlatformAdmin", () => {
  it("redirects to /login without a session", async () => {
    getSession.mockResolvedValue(null);
    await expect(requirePlatformAdmin()).rejects.toMatchObject({ digest: expect.stringContaining("/login") });
  });

  it("redirects to /no-access for a non-admin user", async () => {
    getSession.mockResolvedValue({ user: { id: "u1", role: "user" } });
    await expect(requirePlatformAdmin()).rejects.toMatchObject({ digest: expect.stringContaining("/no-access") });
  });

  it("returns the user id for a platform admin, with no tenant lookup", async () => {
    getSession.mockResolvedValue({ user: { id: "u1", role: "admin" } });
    await expect(requirePlatformAdmin()).resolves.toEqual({ userId: "u1" });
  });
});
