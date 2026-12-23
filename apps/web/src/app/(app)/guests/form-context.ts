import { getTranslations } from "next-intl/server";
import { eventLabel, getWedding, listEvents, type Wedding } from "@app/module-wedding";
import { isLocale, type Locale } from "@app/shared/locale";
import { appLocale } from "@/lib/app-locale";
import type { WebContext } from "@/lib/context";
import type { EventOption } from "./guest-forms";

/** What the guest form needs besides the guest: the wedding (null before setup), its events and side labels. */
export async function loadFormContext(ctx: WebContext): Promise<{
  wedding: Wedding | null;
  events: (EventOption & { defaultInvited: boolean })[];
  sides: { value: string; label: string }[];
  defaultLocale: Locale;
}> {
  const locale = await appLocale();
  const wedding = await getWedding(ctx);
  const tw = await getTranslations({ locale, namespace: "wedding" });
  const events = wedding ? await listEvents(ctx) : [];
  return {
    wedding,
    events: events.map((e) => ({
      id: e.id,
      label: eventLabel(e, locale),
      // The same rule as the guest import: events open to RSVP and not reserved for family.
      defaultInvited: e.rsvpEnabled && !e.familyOnly,
    })),
    sides: (["groom", "bride", "both"] as const).map((s) => ({ value: s, label: tw(`options.${s}`) })),
    defaultLocale: wedding && isLocale(wedding.defaultLocale) ? wedding.defaultLocale : "vi",
  };
}
