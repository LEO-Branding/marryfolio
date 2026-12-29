import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { requirePlatformAdmin } from "@/lib/admin-guard";
import { requestLocale } from "@/lib/app-locale";
import { extraPlatformTabs } from "@/lib/edition-ui";
import { Button } from "@/components/ui/button";
import { LocaleSwitcher } from "@/components/locale-switcher";

// The layout guard is only UX; every page and server action repeats the real guard (RSC segment requests
// can skip layouts, and server actions are public endpoints).
export default async function PlatformLayout({ children }: { children: React.ReactNode }) {
  await requirePlatformAdmin();
  const locale = await requestLocale();
  const t = await getTranslations({ locale, namespace: "platform" });

  const tabs = [
    { href: "/platform/tenants", label: t("layout.tabs.tenants") },
    { href: "/platform/users", label: t("layout.tabs.users") },
    ...extraPlatformTabs.map((tab) => ({ href: tab.href, label: tab.label(locale) })),
    { href: "/admin/ops", label: t("layout.tabs.ops") },
  ];

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="font-display text-xl font-semibold text-foreground">{t("layout.title")}</h1>
        <div className="flex items-center gap-4">
          <LocaleSwitcher />
          <Button asChild variant="ghost" className="text-muted-foreground">
            <Link href="/">{t("layout.backToApp")}</Link>
          </Button>
        </div>
      </div>
      <nav className="flex flex-wrap gap-1 border-b border-border">
        {tabs.map((tab) => (
          <Button key={tab.href} asChild variant="ghost" className="h-11 rounded-b-none px-4 md:h-9">
            <Link href={tab.href}>{tab.label}</Link>
          </Button>
        ))}
      </nav>
      <main>{children}</main>
    </div>
  );
}
