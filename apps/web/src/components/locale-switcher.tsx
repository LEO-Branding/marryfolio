"use client";
import { useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { LOCALES } from "@app/shared/locale";
import { setLocaleAction } from "@/i18n/locale-action";

// `compact` keeps the label for assistive tech only, so the shell header fits a phone.
export function LocaleSwitcher({ compact = false }: { compact?: boolean } = {}) {
  const locale = useLocale();
  const t = useTranslations("common");
  const [pending, startTransition] = useTransition();

  return (
    <label className="flex items-center gap-2 text-sm">
      <span className={compact ? "sr-only" : "text-muted-foreground"}>{t("language")}</span>
      <select
        value={locale}
        disabled={pending}
        onChange={(e) => {
          const next = e.target.value;
          startTransition(() => setLocaleAction(next));
        }}
        className="h-9 max-md:h-11 rounded-md border border-input bg-background px-2 text-sm text-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-50"
      >
        {LOCALES.map((l) => (
          <option key={l} value={l}>
            {l === "vi" ? t("languageVi") : t("languageJa")}
          </option>
        ))}
      </select>
    </label>
  );
}
