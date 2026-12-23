import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { appName } from "@app/app-config";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { Button } from "@/components/ui/button";
import { DEMO_MARKETS, type DemoMarket } from "@/lib/demo";
import { DEMO_SESSION_PATH, demoMode } from "@/lib/demo-mode";

// The flag is read per request: one image serves both the product and the demo.
export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false } };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const linkClass = "inline-flex min-h-11 items-center text-sm text-primary underline underline-offset-4";

export default async function DemoPage({ searchParams }: { searchParams: SearchParams }) {
  if (!demoMode()) notFound();
  const t = await getTranslations("auth.demo");
  const { error } = await searchParams;
  // Plain form posts: they work before hydration and carry no credential.
  const enter = (market: DemoMarket, label: string, variant: "default" | "outline") => (
    <form method="post" action={DEMO_SESSION_PATH}>
      <input type="hidden" name="market" value={market} />
      <Button type="submit" size="lg" variant={variant} className="h-11 w-full">
        {label}
      </Button>
    </form>
  );

  return (
    <main className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-2">
        <h1 className="font-display text-xl font-semibold">{t("title", { app: appName })}</h1>
        <LocaleSwitcher compact />
      </div>
      <p className="text-sm text-muted-foreground">{t("intro")}</p>
      {error !== undefined && (
        <p role="alert" className="text-sm text-destructive">
          {error === "busy" ? t("busy") : t("failed")}
        </p>
      )}
      <div className="flex flex-col gap-2">
        {enter("vn", t("enterVn"), "default")}
        {enter("jp", t("enterJp"), "outline")}
        <p className="text-xs text-muted-foreground">{t("jpHint")}</p>
      </div>
      <section className="border-t border-border pt-4">
        <h2 className="text-sm font-medium">{t("guestSide")}</h2>
        {([["vn", t("vietnam")], ["jp", t("japan")]] as const).map(([market, name]) => (
          <div key={market} role="group" aria-label={name} className="flex flex-wrap items-center gap-x-4">
            <span className="text-sm text-muted-foreground">{name}</span>
            <a href={DEMO_MARKETS[market].invitationPath} className={linkClass}>
              {t("invitation")}
            </a>
            <a href={DEMO_MARKETS[market].rsvpPath} className={linkClass}>
              {t("rsvp")}
            </a>
          </div>
        ))}
      </section>
      <p className="text-xs text-muted-foreground">{t("shared")}</p>
    </main>
  );
}
