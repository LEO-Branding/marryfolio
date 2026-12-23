"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { entitlements, policy } from "@app/app-config";
import {
  acceptInvite,
  acceptInviteAsExisting,
  peekInvite,
  switchTenant,
  switchTenantForNewSession,
} from "@app/core";
import { demoRefusal, runPublicAction, type ActionState } from "@/lib/action";
import { requestLocale } from "@/lib/app-locale";
import { sessionRefOf } from "@/lib/context";
import { errorMessage } from "@/lib/errors";
import { inviteSchema } from "@/lib/forms/invite";
import { auth, db } from "@/lib/server";

// New-account path. An email that already has an account is always email_taken here: no password is
// ever checked against an existing account, so an invite link is not a password oracle.
export async function acceptInviteAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  // runPublicAction refuses too, but only after the invite below has been read.
  const refused = await demoRefusal(false, requestLocale);
  if (refused) return refused;
  // The account email is fixed by the invite: read it before acceptInvite consumes the token.
  let email: string;
  try {
    email = (await peekInvite(db, String(formData.get("token") ?? ""))).email;
  } catch (err) {
    return { ok: false, error: errorMessage(err, await requestLocale()) };
  }
  return runPublicAction(inviteSchema, formData, async (input) => {
    const { tenantId, userId } = await acceptInvite(db, auth, input);
    // nextCookies() (lib/server.ts) turns this into a Set-Cookie on the action response.
    const signIn = await auth.api.signInEmail({
      body: { email, password: input.password },
      headers: await headers(),
    });
    // A fresh session has no active tenant, which would resolve to the oldest membership.
    await switchTenantForNewSession(db, policy, { token: signIn.token, userId }, tenantId, entitlements);
    redirect("/overview");
  });
}

const tokenOnly = z.object({ token: z.string().min(1) });

// Existing-account path: only the signed-in owner of the invited email may accept. It creates no
// session; the user already has one, which is pointed at the invited tenant afterwards.
export async function acceptExistingInviteAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return runPublicAction(tokenOnly, formData, async ({ token }) => {
    const session = await auth.api.getSession({ headers: await headers() });
    const { tenantId } = await acceptInviteAsExisting(db, { token, userId: session?.user.id ?? null });
    await switchTenant(db, policy, sessionRefOf(session!), tenantId, entitlements);
    redirect("/overview");
  });
}
