import { getTranslations } from "next-intl/server";
import { getWedding, listGuests } from "@app/module-wedding";
import { GIFT_METHODS } from "@app/module-wedding/gifts";
import { appLocale } from "@/lib/app-locale";
import type { WebContext } from "@/lib/context";
import type { GiftFormOptions } from "./gift-forms";

/** Guest, method and side choices for the gift form, plus the wedding's default currency (null before setup). */
export async function loadGiftFormContext(ctx: WebContext): Promise<{ options: GiftFormOptions; currency: string | null }> {
  const locale = await appLocale();
  const t = await getTranslations({ locale, namespace: "gifts" });
  const tw = await getTranslations({ locale, namespace: "wedding" });
  const [wedding, guests] = await Promise.all([getWedding(ctx), listGuests(ctx)]);
  return {
    currency: wedding?.currency ?? null,
    options: {
      guests: guests
        .toSorted((a, b) => a.displayName.localeCompare(b.displayName, locale))
        .map((g) => ({ id: g.id, label: `${g.inviteCode ?? "-----"} · ${g.displayName}` })),
      methods: GIFT_METHODS.map((m) => ({ value: m, label: t(`method.${m}`) })),
      sides: (["groom", "bride", "both"] as const).map((s) => ({ value: s, label: tw(`options.${s}`) })),
    },
  };
}
