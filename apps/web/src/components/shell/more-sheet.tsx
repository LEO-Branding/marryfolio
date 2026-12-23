"use client";
import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { SourceLink } from "@/components/source-link";
import { Sheet, SheetClose, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { activeHref, groupNav } from "@/lib/nav-meta";
import type { NavLink as NavItem } from "@/lib/nav";
import { NavLink } from "./nav-link";
import { WorkspaceSelect } from "./workspace-select";

export function MoreSheet({
  open,
  onOpenChange,
  links,
  allHrefs,
  pathname,
  tenants,
  activeTenantId,
  sourceUrl,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  links: NavItem[];
  allHrefs: string[];
  pathname: string;
  tenants: { tenantId: string; name: string }[];
  activeTenantId: string;
  sourceUrl: string | null;
}) {
  const t = useTranslations("auth");
  const tc = useTranslations("common");
  const current = activeHref(pathname, allHrefs);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" showCloseButton={false} aria-describedby={undefined} className="max-h-[85dvh] overflow-y-auto p-4">
        <div className="flex items-center justify-between">
          <SheetTitle className="font-display text-lg">{tc("more")}</SheetTitle>
          <SheetClose
            aria-label={tc("closeMenu")}
            className="inline-flex size-11 items-center justify-center rounded-md text-muted-foreground hover:bg-accent"
          >
            <X className="size-4" aria-hidden />
          </SheetClose>
        </div>
        <nav aria-label={tc("more")} className="flex flex-col gap-4">
          {groupNav(links).map((g) => (
            <div key={g.group} className="flex flex-col gap-1">
              <p className="px-3 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                {t(`shell.groups.${g.group}`)}
              </p>
              {g.links.map((l) => (
                <NavLink
                  key={l.href}
                  href={l.href}
                  label={l.label}
                  icon={l.icon}
                  active={l.href === current}
                  onNavigate={() => onOpenChange(false)}
                />
              ))}
            </div>
          ))}
        </nav>
        <div className="flex flex-col gap-3 border-t border-border pt-4">
          <WorkspaceSelect tenants={tenants} activeTenantId={activeTenantId} />
          <LocaleSwitcher />
          <SourceLink url={sourceUrl} label={tc("sourceCode")} className="self-start py-2" />
        </div>
      </SheetContent>
    </Sheet>
  );
}
