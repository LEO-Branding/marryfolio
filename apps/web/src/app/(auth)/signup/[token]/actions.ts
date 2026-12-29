"use server";

import { headers } from "next/headers";
import { redirect, unstable_rethrow } from "next/navigation";
import { entitlements, policy } from "@app/app-config";
import {
  completeSignup,
  InvalidStateError,
  NotFoundError,
  safeErr,
  SIGNUP_COUNTRIES,
  switchTenantForNewSession,
} from "@app/core";
import { setLocaleAction } from "@/i18n/locale-action";
import { runPublicAction, type ActionState } from "@/lib/action";
import { requestLocale } from "@/lib/app-locale";
import { signupCompleteSchema } from "@/lib/forms/signup";
import { translatorFor } from "@/lib/i18n";
import { auth, db, logger } from "@/lib/server";
import { publicSignup } from "@/lib/signup-config";

export async function completeSignupAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  let deadLink = false;
  const state = await runPublicAction(signupCompleteSchema, formData, async (input) => {
    if (!publicSignup()) throw new NotFoundError("signup");
    let account: Awaited<ReturnType<typeof completeSignup>>;
    try {
      account = await completeSignup(db, auth, input);
    } catch (err) {
      unstable_rethrow(err);
      deadLink = err instanceof InvalidStateError && err.code === "signup_link_invalid";
      throw err;
    }
    // The account exists and the link is used up from here on: any failure has to end at the login page.
    let target = "/overview";
    try {
      // nextCookies() (lib/server.ts) turns this into a Set-Cookie on the action response.
      const signIn = await auth.api.signInEmail({
        body: { email: account.email, password: input.password },
        headers: await headers(),
      });
      await switchTenantForNewSession(
        db,
        policy,
        { token: signIn.token, userId: account.userId },
        account.tenantId,
        entitlements,
      );
    } catch (err) {
      unstable_rethrow(err);
      logger.error({ err: safeErr(err) }, "sign-in after sign-up failed");
      target = "/login";
    }
    await setLocaleAction(SIGNUP_COUNTRIES[input.country].locale);
    redirect(target);
  });
  if (!deadLink || !state || state.ok) return state;
  const t = translatorFor(await requestLocale(), "auth");
  return { ...state, link: { href: "/signup", label: t("signup.again") } };
}
