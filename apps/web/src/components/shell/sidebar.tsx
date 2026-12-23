"use client";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { activeHref, groupNav } from "@/lib/nav-meta";
import type { NavLink as NavItem } from "@/lib/nav";
import { SourceLink } from "@/components/source-link";
import { NavLink } from "./nav-link";

export function Sidebar({
  links,
  appName,
  tenantName,
  daysLabel,
  sourceUrl,
}: {
  links: NavItem[];
  appName: string;
  tenantName: string;
  daysLabel: string | null;
  sourceUrl: string | null;
}) {
  const t = useTranslations("auth");
  const tc = useTranslations("common");
  const pathname = usePathname();
  const current = activeHref(
    pathname,
    links.map((l) => l.href),
  );

  return (
    <aside className="scroll-reveal sticky top-0 hidden h-screen w-60 shrink-0 flex-col gap-6 overflow-y-auto border-r border-sidebar-border bg-sidebar p-4 text-sidebar-foreground lg:flex print:hidden">
      <div className="font-display px-2 text-xl font-semibold">{appName}</div>
      <div className="flex flex-col gap-1 rounded-lg border border-sidebar-border bg-card px-3 py-3 text-card-foreground">
        <p className="truncate text-sm font-medium">{tenantName}</p>
        {daysLabel && <p className="text-xs text-muted-foreground">{daysLabel}</p>}
      </div>
      <nav aria-label={appName} className="flex flex-col gap-5">
        {groupNav(links).map((g) => (
          <div key={g.group} className="flex flex-col gap-1">
            <p className="px-3 text-xs font-medium tracking-wide text-muted-foreground uppercase">
              {t(`shell.groups.${g.group}`)}
            </p>
            {g.links.map((l) => (
              <NavLink key={l.href} href={l.href} label={l.label} icon={l.icon} active={l.href === current} />
            ))}
          </div>
        ))}
      </nav>
      <SourceLink url={sourceUrl} label={tc("sourceCode")} className="mt-auto self-start px-3" />
    </aside>
  );
}
