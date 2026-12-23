import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const PASSWORD = "p".repeat(20);
const h = vi.hoisted(() => ({ signIn: vi.fn(), switchTenant: vi.fn(), tenants: [] as { id: string }[], error: vi.fn() }));
vi.mock("@app/core", async (orig) => ({ ...(await orig<object>()), switchTenantForNewSession: (...a: unknown[]) => h.switchTenant(...a) }));
vi.mock("@/lib/server", () => ({
  auth: { api: { signInEmail: (a: unknown) => h.signIn(a) } },
  db: { select: () => ({ from: () => ({ where: async () => h.tenants }) }) },
  env: { APP_DEMO_PASSWORD: "p".repeat(20) },
  logger: { error: h.error },
}));

import { entitlements } from "@app/app-config";
import { POST } from "./route";

const post = (market?: string) => {
  const body = new FormData();
  if (market !== undefined) body.set("market", market);
  return POST(new Request("http://localhost/api/demo/session", { method: "POST", body }));
};

beforeEach(() => {
  vi.stubEnv("APP_DEMO_DEPLOYMENT", "1");
  h.tenants = [{ id: "t1" }];
  h.switchTenant.mockReset();
  h.signIn.mockReset().mockImplementation(async () =>
    Response.json({ token: "tok", user: { id: "u1" } }, { headers: { "set-cookie": "better-auth.session_token=t; Path=/; HttpOnly" } }),
  );
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/demo/session", () => {
  it("does not exist without the flag", async () => {
    vi.stubEnv("APP_DEMO_DEPLOYMENT", "");
    expect((await post("vn")).status).toBe(404);
    expect(h.signIn).not.toHaveBeenCalled();
  });

  it("signs in the member account, never the admin, and opens the chosen tenant", async () => {
    for (const market of ["vn", "jp"]) {
      const res = await post(market);
      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toBe("/overview");
      expect(res.headers.get("set-cookie")).toContain("better-auth.session_token=t");
      expect((h.signIn.mock.lastCall![0] as { body: unknown }).body).toEqual({ email: "member@example.com", password: PASSWORD });
      expect(h.switchTenant.mock.lastCall!.slice(2)).toEqual([{ token: "tok", userId: "u1" }, "t1", entitlements]);
    }
  });

  it("goes back to the choice for any other market name", async () => {
    for (const market of [undefined, "admin", "constructor", "demo-vn"]) {
      expect((await post(market)).headers.get("location"), String(market)).toBe("/demo");
    }
    expect(h.signIn).not.toHaveBeenCalled();
  });

  it("hands out no session when the sign-in fails or the tenant is missing, and logs no password", async () => {
    h.signIn.mockResolvedValueOnce(new Response(null, { status: 401 }));
    const refused = await post("vn");
    h.tenants = [];
    const empty = await post("vn");
    for (const res of [refused, empty]) {
      expect(res.headers.get("location")).toBe("/demo?error=1");
      expect(res.headers.get("set-cookie")).toBeNull();
    }
    expect(JSON.stringify(h.error.mock.calls)).not.toContain(PASSWORD);
  });
});
