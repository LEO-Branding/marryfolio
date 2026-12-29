"use server";

import { headers } from "next/headers";
import { appName, mailTemplates } from "@app/app-config";
import { dispatchNow, NotFoundError, requestSignup, safeErr } from "@app/core";
import { runPublicAction, type ActionState } from "@/lib/action";
import { requestLocale } from "@/lib/app-locale";
import { signupRequestSchema } from "@/lib/forms/signup";
import { translatorFor } from "@/lib/i18n";
import { requireMailDomain, requireMailer } from "@/lib/mail";
import { clientIpHash } from "@/lib/rate-limit";
import { db, env, logger } from "@/lib/server";
import { legalDetails, publicSignup } from "@/lib/signup-config";

/** Answers the same for a known and an unknown address. */
export async function requestSignupAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return runPublicAction(signupRequestSchema, formData, async ({ email }) => {
    if (!publicSignup()) throw new NotFoundError("signup");
    const locale = await requestLocale();
    const { mailId } = await requestSignup(db, {
      email,
      ipHash: clientIpHash(await headers(), env.BETTER_AUTH_SECRET),
      locale,
      termsVersion: legalDetails().effectiveDate,
      mail: { templates: mailTemplates, baseUrl: env.BETTER_AUTH_URL, mailDomain: requireMailDomain(), appName },
      onSiteLimit: () => logger.error("sign-up refused: the site limit is reached"),
    });
    if (mailId) {
      // Not awaited: a slower answer for one kind of address would tell them apart. A row that is not sent here
      // stays queued for the next `mail` run.
      void (async () =>
        dispatchNow({ db, mailer: requireMailer(), log: logger, now: () => new Date() }, mailId))().catch(
        (err: unknown) => logger.error({ err: safeErr(err), emailOutboxId: mailId }, "sign-up mail dispatch failed"),
      );
    }
    return translatorFor(locale, "auth")("signup.sent");
  });
}
