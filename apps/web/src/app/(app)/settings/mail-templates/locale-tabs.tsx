import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { LOCALES, type Locale } from "@app/shared/locale";
import { appLocale } from "@/lib/app-locale";

/** The template language being edited is the `?locale=` search param, independent of the UI language. */
export async function LocaleTabs({ basePath, active }: { basePath: string; active: Locale }) {
  const t = await getTranslations({ locale: await appLocale(), namespace: "settings" });
  return (
    <nav className="flex gap-2 text-sm">
      {LOCALES.map((l) => (
        <Link
          key={l}
          href={`${basePath}?locale=${l}`}
          aria-current={l === active ? "page" : undefined}
          className={`rounded border px-3 py-1 ${l === active ? "bg-zinc-100 font-medium dark:bg-zinc-800" : ""}`}
        >
          {t(`mailTemplates.localeNames.${l}`)}
        </Link>
      ))}
    </nav>
  );
}
