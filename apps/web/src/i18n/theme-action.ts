"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { parseTheme, THEME_COOKIE } from "@/lib/theme";

export async function setThemeAction(theme: string): Promise<{ ok: boolean }> {
  // Client input: anything parseTheme would coerce is refused, so the caller can roll its optimistic change back.
  if (parseTheme(theme) !== theme) return { ok: false };
  (await cookies()).set(THEME_COOKIE, theme, {
    maxAge: 60 * 60 * 24 * 365,
    sameSite: "lax",
    path: "/",
  });
  revalidatePath("/", "layout");
  return { ok: true };
}
