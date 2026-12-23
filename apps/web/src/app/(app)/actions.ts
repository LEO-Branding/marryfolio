"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { entitlements, policy } from "@app/app-config";
import { ForbiddenError, switchTenant } from "@app/core";
import { demoRefusal } from "@/lib/action";
import { requestLocale } from "@/lib/request-locale";
import { sessionRefOf } from "@/lib/context";
import { auth, db } from "@/lib/server";

export async function switchTenantAction(tenantId: string): Promise<void> {
  // Reads and writes the session without runAction, so a demo's limit is applied here.
  if (await demoRefusal(true, requestLocale)) return;
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/login");
  // The id is client input: a malformed one is treated like a tenant the user is not in.
  const id = z.uuid().safeParse(tenantId);
  try {
    if (!id.success) throw new ForbiddenError("no_membership");
    await switchTenant(db, policy, sessionRefOf(session), id.data, entitlements);
  } catch (err) {
    // A tenant the user does not belong to leaves the active tenant unchanged.
    if (!(err instanceof ForbiddenError)) throw err;
  }
  // The (app) layout (tenant name, switcher value, nav language) is cached on the client; without this it keeps
  // showing the previous tenant after the redirect.
  revalidatePath("/", "layout");
  redirect("/overview");
}
