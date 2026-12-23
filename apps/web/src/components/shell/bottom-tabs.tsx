"use client";
import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu } from "lucide-react";
import { useTranslations } from "next-intl";
import { activeHref, bottomTabs, navMeta } from "@/lib/nav-meta";
import type { NavLink as NavItem } from "@/lib/nav";
import { cn } from "@/lib/utils";
import { MoreSheet } from "./more-sheet";

const tabClass =
  "flex min-h-14 min-w-11 flex-1 flex-col items-center justify-center gap-0.5 px-1 text-xs font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

export function BottomTabs({
  links,
  appName,
  tenants,
  activeTenantId,
  sourceUrl,
}: {
  links: NavItem[];
  appName: string;
  tenants: { tenantId: string; name: string }[];
  activeTenantId: string;
  sourceUrl: string | null;
}) {
  const tc = useTranslations("common");
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const hrefs = links.map((l) => l.href);
  const { tabs, more } = bottomTabs(links);
  const current = activeHref(pathname, hrefs);
  const moreActive = current !== null && more.some((l) => l.href === current);

  return (
    <>
      <nav
        aria-label={appName}
        className="fixed inset-x-0 bottom-0 z-40 flex border-t border-border bg-card pb-[env(safe-area-inset-bottom)] lg:hidden print:hidden"
      >
        {tabs.map((tab) => {
          const Icon = navMeta(tab.href).icon;
          const active = tab.href === current;
          return (
            <Link
              key={tab.href}
              href={tab.href}
              aria-current={active ? "page" : undefined}
              className={cn(tabClass, active ? "text-foreground" : "text-muted-foreground")}
            >
              <Icon className="size-5" aria-hidden />
              <span className="max-w-full truncate">{tab.label}</span>
            </Link>
          );
        })}
        {more.length > 0 && (
          <button
            type="button"
            onClick={() => setOpen(true)}
            aria-haspopup="dialog"
            aria-expanded={open}
            className={cn(tabClass, moreActive ? "text-foreground" : "text-muted-foreground")}
          >
            <Menu className="size-5" aria-hidden />
            <span>{tc("more")}</span>
          </button>
        )}
      </nav>
      <MoreSheet
        open={open}
        onOpenChange={setOpen}
        links={more}
        allHrefs={hrefs}
        pathname={pathname}
        tenants={tenants}
        activeTenantId={activeTenantId}
        sourceUrl={sourceUrl}
      />
    </>
  );
}
