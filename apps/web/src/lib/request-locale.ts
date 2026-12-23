import { cookies } from "next/headers";
import { pickLocale, type Locale } from "@app/shared/locale";
import { LOCALE_COOKIE } from "@/i18n/locale-cookie";

// Own module, free of the DB and the context: lib/server.ts (the reset mail) needs it without an import cycle.
/** Locale outside a workspace (auth and platform pages, which have no wedding): the user's own choice, else vi. */
export async function requestLocale(): Promise<Locale> {
  return pickLocale([(await cookies()).get(LOCALE_COOKIE)?.value], "vi");
}
