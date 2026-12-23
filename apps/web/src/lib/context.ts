import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { entitlements, policy } from "@app/app-config";
import {
  ForbiddenError,
  listMyTenants,
  resolveContext,
  type SessionRef,
  type TenantContext,
} from "@app/core";
import { eq, schema } from "@app/db";
import { auth, db } from "@/lib/server";

export type WebContext = TenantContext & {
  userName: string;
  userEmail: string;
  tenants: { tenantId: string; name: string }[];
  isPlatformAdmin: boolean;
};

// Both mean "signed in but not allowed into any tenant"; unknown_role is a role a vertical removed.
const NO_ACCESS_CODES = ["no_membership", "unknown_role"];

/** Built only from the server-validated better-auth session, never from request input. */
export function sessionRefOf(session: {
  session: { id: string; activeTenantId?: string | null };
  user: { id: string };
}): SessionRef {
  return {
    id: session.session.id,
    userId: session.user.id,
    activeTenantId: session.session.activeTenantId ?? null,
  };
}

/** Session -> tenant membership. Every authenticated page and action resolves through here. */
export const getContext = cache(async (): Promise<WebContext> => {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/login");
  // banUser deletes sessions, but a sign-in that read the user before the ban committed can still hold one.
  if (session.user.banned) {
    await db.delete(schema.session).where(eq(schema.session.id, session.session.id));
    redirect("/login");
  }
  const ref = sessionRefOf(session);
  try {
    const ctx = await resolveContext(db, policy, ref, entitlements);
    const tenants = await listMyTenants(db, session.user.id);
    return {
      ...ctx,
      userName: session.user.name,
      userEmail: session.user.email,
      tenants,
      isPlatformAdmin: session.user.role === "admin",
    };
  } catch (err) {
    if (err instanceof ForbiddenError && NO_ACCESS_CODES.includes(err.code)) redirect("/no-access");
    throw err;
  }
});
