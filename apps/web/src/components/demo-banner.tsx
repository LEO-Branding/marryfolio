import type { Locale } from "@app/shared/locale";
import { DEMO_MARKETS, type DemoMarket } from "@/lib/demo";
import { DEMO_PATH } from "@/lib/demo-mode";
import { translatorFor } from "@/lib/i18n";

const linkClass = "inline-flex min-h-11 items-center font-medium underline underline-offset-4 lg:min-h-9";

/** Shown on every signed-in page of a demo deployment. Plain links: both targets are outside the app shell. */
export function DemoBanner({ locale, market }: { locale: Locale; market: DemoMarket }) {
  const t = translatorFor(locale, "auth");
  return (
    <aside className="flex flex-wrap items-center gap-x-4 border-b border-border bg-card px-4 text-sm text-warning sm:px-6 lg:px-8 print:hidden">
      <p className="py-2">{t("demo.banner")}</p>
      <a href={DEMO_MARKETS[market].invitationPath} className={linkClass}>
        {t("demo.viewInvitation")}
      </a>
      <a href={DEMO_PATH} className={linkClass}>
        {t("demo.switch")}
      </a>
    </aside>
  );
}
