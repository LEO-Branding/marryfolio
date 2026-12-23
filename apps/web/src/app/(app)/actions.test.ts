import { beforeEach, describe, expect, it, vi } from "vitest";

const getSession = vi.fn();
const switchTo = vi.fn();
const redirectTo = vi.fn((to: string): never => {
  throw new Error(`REDIRECT:${to}`);
});

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
const revalidate = vi.fn();
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidate(...a) }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => redirectTo(to) }));
vi.mock("@/lib/server", () => ({ db: {}, auth: { api: { getSession: () => getSession() } } }));
vi.mock("@app/core", async (orig) => ({
  ...(await orig<typeof import("@app/core")>()),
  switchTenant: (...a: unknown[]) => switchTo(...a),
}));

import { ForbiddenError } from "@app/core";
import { switchTenantAction } from "./actions";

const session = { session: { id: "s1", activeTenantId: null }, user: { id: "u1" } };
const UUID = "0b7f3f0e-6f43-4b8e-9b0a-3f1f7a6c2d11";

beforeEach(() => {
  getSession.mockReset().mockResolvedValue(session);
  switchTo.mockReset();
  redirectTo.mockClear();
  revalidate.mockClear();
});

describe("switchTenantAction", () => {
  it("a malformed tenant id stays put and goes to /overview instead of throwing", async () => {
    await expect(switchTenantAction("not-a-uuid")).rejects.toThrow("REDIRECT:/overview");
    expect(switchTo).not.toHaveBeenCalled();
  });
  it("a valid id the user is not in stays put", async () => {
    switchTo.mockRejectedValue(new ForbiddenError("no_membership"));
    await expect(switchTenantAction(UUID)).rejects.toThrow("REDIRECT:/overview");
    expect(switchTo).toHaveBeenCalledTimes(1);
  });
  it("a successful switch refreshes the whole layout before it redirects", async () => {
    switchTo.mockResolvedValue(undefined);
    await expect(switchTenantAction(UUID)).rejects.toThrow("REDIRECT:/overview");
    expect(revalidate).toHaveBeenCalledWith("/", "layout");
  });
  it("no session goes to /login", async () => {
    getSession.mockResolvedValue(null);
    await expect(switchTenantAction(UUID)).rejects.toThrow("REDIRECT:/login");
  });
});
