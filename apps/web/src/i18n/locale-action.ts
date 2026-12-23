"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { isLocale } from "@app/shared/locale";
import { LOCALE_COOKIE } from "./request";

export async function setLocaleAction(locale: string): Promise<void> {
  // Client input: an unsupported value is ignored rather than stored.
  if (!isLocale(locale)) return;
  (await cookies()).set(LOCALE_COOKIE, locale, {
    maxAge: 60 * 60 * 24 * 365,
    sameSite: "lax",
    path: "/",
  });
  revalidatePath("/", "layout");
}
