import { entitlements, policy } from "@app/app-config";
import { safeErr, switchTenantForNewSession } from "@app/core";
import { eq, schema } from "@app/db";
import { demoUserEmail } from "@app/module-wedding/demo";
import { DEMO_MARKETS, DEMO_ROLE, isDemoMarket, type DemoMarket } from "@/lib/demo";
import { DEMO_PATH, demoMode } from "@/lib/demo-mode";
import { auth, db, env, logger } from "@/lib/server";

export const dynamic = "force-dynamic";

// Location stays relative: behind a reverse proxy req.url carries the container's own host.
function redirectTo(location: string, headers = new Headers()): Response {
  headers.set("location", location);
  return new Response(null, { status: 303, headers });
}

/** The demo account is a member of both sample weddings; without this the session opens in the oldest one. */
async function enterMarket(session: { token: string; userId: string }, market: DemoMarket): Promise<void> {
  const slug = DEMO_MARKETS[market].tenantSlug;
  const [tenant] = await db.select({ id: schema.tenants.id }).from(schema.tenants).where(eq(schema.tenants.slug, slug));
  if (!tenant) throw new Error(`demo tenant ${slug} does not exist`);
  await switchTenantForNewSession(db, policy, session, tenant.id, entitlements);
}

/** Signs a visitor of the public demo in as the shared demo account; the password never leaves the server. */
export async function POST(req: Request): Promise<Response> {
  if (!demoMode()) return Response.json({ error: "not_found" }, { status: 404 });
  const market = (await req.formData().catch(() => null))?.get("market");
  if (!isDemoMarket(market)) return redirectTo(DEMO_PATH);
  try {
    const signedIn = await auth.api.signInEmail({
      body: { email: demoUserEmail(DEMO_ROLE), password: env.APP_DEMO_PASSWORD ?? "" },
      headers: req.headers,
      asResponse: true,
    });
    if (!signedIn.ok) throw new Error(`demo sign-in answered ${signedIn.status}`);
    const { token, user } = (await signedIn.json()) as { token: string; user: { id: string } };
    await enterMarket({ token, userId: user.id }, market);
    const headers = new Headers();
    for (const cookie of signedIn.headers.getSetCookie()) headers.append("set-cookie", cookie);
    return redirectTo("/overview", headers);
  } catch (err) {
    logger.error({ err: safeErr(err) }, "demo sign-in failed");
    return redirectTo(`${DEMO_PATH}?error=1`);
  }
}
