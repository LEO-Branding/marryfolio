"use client";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Moon, Sun } from "lucide-react";
import { setThemeAction } from "@/i18n/theme-action";
import { switchTheme, type Theme } from "@/lib/theme";

export function ThemeToggle({ current }: { current: Theme }) {
  const t = useTranslations("common");
  const [theme, setTheme] = useState<Theme>(current);
  const [pending, startTransition] = useTransition();

  function toggle() {
    const next: Theme = theme === "dark" ? "light" : "dark";
    // The class flips right away so the page does not wait for the server round trip; a failed save flips it back.
    startTransition(async () => {
      const shown = await switchTheme({
        previous: theme,
        next,
        show: (value) => {
          document.documentElement.classList.toggle("dark", value === "dark");
          setTheme(value);
        },
        persist: setThemeAction,
      });
      if (shown !== next) console.error("setThemeAction failed; theme restored");
    });
  }

  return (
    <button
      type="button"
      onClick={toggle}
      disabled={pending}
      aria-label={t("theme.toggle")}
      className="inline-flex size-9 max-md:size-11 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-accent-foreground disabled:opacity-50"
    >
      {theme === "dark" ? <Sun className="size-4" aria-hidden /> : <Moon className="size-4" aria-hidden />}
    </button>
  );
}
