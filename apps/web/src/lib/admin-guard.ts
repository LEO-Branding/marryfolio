import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/server";

/**
 * Guard for everything in the (platform) route group: call it at the top of EVERY page and EVERY
 * server action. A layout check alone is not enough (RSC segment requests can skip layouts, and
 * server actions are public endpoints).
 *
 * Reads the better-auth session only and never resolves a tenant: platform admins usually have no
 * membership, so getContext() would send them to /no-access.
 */
export async function requirePlatformAdmin(): Promise<{ userId: string }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/login");
  if (session.user.role !== "admin") redirect("/no-access");
  return { userId: session.user.id };
}
