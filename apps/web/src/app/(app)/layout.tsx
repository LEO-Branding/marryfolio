import { cookies } from "next/headers";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getTranslations } from "next-intl/server";
import { appName, sourceUrl } from "@app/app-config";
import { getWedding, listEvents } from "@app/module-wedding";
import { demoDatasetFor } from "@app/module-wedding/demo";
import JapaneseFontsLoader from "@/app/japanese-fonts-loader";
import { DemoBanner } from "@/components/demo-banner";
import { AppHeader } from "@/components/shell/app-header";
import { BottomTabs } from "@/components/shell/bottom-tabs";
import { Sidebar } from "@/components/shell/sidebar";
import { SkipLink } from "@/components/shell/skip-link";
import { TooltipProvider } from "@/components/ui/tooltip";
import { appLocale } from "@/lib/app-locale";
import { getContext } from "@/lib/context";
import { demoMode } from "@/lib/demo-mode";
import { extraNav } from "@/lib/edition-ui";
import { messagesFor } from "@/lib/i18n";
import { navFor } from "@/lib/nav";
import { sidebarCountdown } from "@/lib/overview";
import { THEME_COOKIE, parseTheme } from "@/lib/theme";

// Defense in depth: proxy.ts chỉ check cookie tồn tại; getContext xác thực session và membership THẬT qua DB.
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getContext();
  // Without a chosen language the workspace follows the wedding's default locale, not the request default (vi).
  const locale = await appLocale();
  // The root layout loads the Japanese fonts only from the language cookie; a ja workspace without that cookie
  // (the wedding's default locale) would otherwise render :lang(ja) text with undefined font variables.
  const rootLocale = await getLocale();
  const t = await getTranslations({ locale, namespace: "auth" });
  const to = await getTranslations({ locale, namespace: "overview" });
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);
  // /profile lives in the user menu, not in the nav.
  const links = [
    { href: "/overview", label: t("shell.overview") },
    ...navFor(ctx, locale),
    ...extraNav((action) => ctx.policy.can(ctx.role, action)).map((item) => ({ href: item.href, label: item.label(locale) })),
    ...(ctx.isPlatformAdmin ? [{ href: "/platform", label: t("shell.platform") }] : []),
  ];
  const tenantName = ctx.tenants.find((tenant) => tenant.tenantId === ctx.tenantId)?.name ?? "";

  // The countdown is a wedding read: a role without wedding.read gets no days line.
  const countdown = await sidebarCountdown({
    can: (action) => ctx.policy.can(ctx.role, action),
    hasWedding: async () => (await getWedding(ctx)) !== null,
    listEvents: () => listEvents(ctx),
    timeZone: ctx.timezone,
    now: new Date(),
  });
  const daysLabel = countdown && (countdown.daysLeft === 0 ? to("countdown.today") : to("countdown.daysLeft", { n: countdown.daysLeft }));

  return (
    <NextIntlClientProvider locale={locale} messages={messagesFor(locale)}>
      <TooltipProvider>
        {/* font-sans here re-resolves the family where :lang(ja) redefines --font-sans; body resolved it already. */}
        <div lang={locale} className="flex min-h-screen font-sans">
          {locale === "ja" && rootLocale !== "ja" ? <JapaneseFontsLoader /> : null}
          <SkipLink />
          <Sidebar links={links} appName={appName} tenantName={tenantName} daysLabel={daysLabel} sourceUrl={sourceUrl} />
          <div className="flex min-w-0 flex-1 flex-col">
            {demoMode() && <DemoBanner locale={locale} market={demoDatasetFor(ctx.timezone).market} />}
            <AppHeader
              appName={appName}
              links={links}
              tenants={ctx.tenants}
              activeTenantId={ctx.tenantId}
              theme={theme}
              userName={ctx.userName}
              userEmail={ctx.userEmail}
            />
            <main
              id="main"
              tabIndex={-1}
              className="flex min-h-0 flex-1 flex-col p-4 pb-24 outline-none sm:p-6 sm:pb-24 lg:p-8 print:p-0"
            >
              {children}
            </main>
          </div>
          <BottomTabs links={links} appName={appName} tenants={ctx.tenants} activeTenantId={ctx.tenantId} sourceUrl={sourceUrl} />
        </div>
      </TooltipProvider>
    </NextIntlClientProvider>
  );
}
