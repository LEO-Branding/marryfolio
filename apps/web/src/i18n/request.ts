import { cookies } from "next/headers";
import { getRequestConfig } from "next-intl/server";
import { isLocale, pickLocale } from "@app/shared/locale";
import { messagesFor } from "@/lib/i18n";
import { LOCALE_COOKIE } from "./locale-cookie";

export { LOCALE_COOKIE };

export default getRequestConfig(async ({ requestLocale }) => {
  // A locale passed by the caller wins; the cookie is only the signed-in user's own preference.
  const requested = await requestLocale;
  const locale = isLocale(requested)
    ? requested
    : pickLocale([(await cookies()).get(LOCALE_COOKIE)?.value], "vi");
  return { locale, messages: messagesFor(locale) };
});
