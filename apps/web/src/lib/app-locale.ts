import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import type { TenantContext } from "@app/core";
import { getWedding } from "@app/module-wedding";
import { isLocale, pickLocale, type Locale } from "@app/shared/locale";
import { getContext } from "@/lib/context";
import { LOCALE_COOKIE } from "@/i18n/locale-cookie";

export { requestLocale } from "@/lib/request-locale";

/**
 * Locale of the signed-in workspace for `ctx`: the user's own choice (cookie), else the wedding's default locale,
 * else vi. Route handlers call this with their apiContext.
 */
export async function localeFor(ctx: TenantContext): Promise<Locale> {
  const chosen = (await cookies()).get(LOCALE_COOKIE)?.value;
  if (isLocale(chosen)) return chosen;
  const wedding = ctx.policy.can(ctx.role, "wedding.read") ? await getWedding(ctx) : null;
  return pickLocale([wedding?.defaultLocale], "vi");
}

/** {@link localeFor} for pages and actions of the (app) area, which pass it to getTranslations / translatorFor. */
export const appLocale = cache(async (): Promise<Locale> => {
  const chosen = (await cookies()).get(LOCALE_COOKIE)?.value;
  if (isLocale(chosen)) return chosen;
  return localeFor(await getContext());
});
