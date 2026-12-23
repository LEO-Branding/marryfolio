import {
  Building2,
  CalendarClock,
  Circle,
  Gift,
  Heart,
  LayoutDashboard,
  Mail,
  MailCheck,
  ScrollText,
  Settings,
  UserCog,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import type { NavLink } from "@/lib/nav";

export type NavGroup = "overview" | "guestsParty" | "preparation" | "admin" | "other";

const GROUP_ORDER: NavGroup[] = ["overview", "guestsParty", "preparation", "admin", "other"];

const META: Record<string, { group: NavGroup; icon: LucideIcon }> = {
  "/overview": { group: "overview", icon: LayoutDashboard },
  "/guests": { group: "guestsParty", icon: Users },
  "/rsvp": { group: "guestsParty", icon: MailCheck },
  "/gifts": { group: "guestsParty", icon: Gift },
  "/wedding": { group: "preparation", icon: Heart },
  "/schedule": { group: "preparation", icon: CalendarClock },
  "/budget": { group: "preparation", icon: Wallet },
  "/settings": { group: "admin", icon: Settings },
  "/settings/staff": { group: "admin", icon: UserCog },
  "/settings/mail-templates": { group: "admin", icon: Mail },
  "/settings/audit": { group: "admin", icon: ScrollText },
  "/platform": { group: "admin", icon: Building2 },
};

export function navMeta(href: string): { group: NavGroup; icon: LucideIcon } {
  return META[href] ?? { group: "other", icon: Circle };
}

export function groupNav(links: NavLink[]): { group: NavGroup; links: (NavLink & { icon: LucideIcon })[] }[] {
  return GROUP_ORDER.map((group) => ({
    group,
    links: links.filter((l) => navMeta(l.href).group === group).map((l) => ({ ...l, icon: navMeta(l.href).icon })),
  })).filter((g) => g.links.length > 0);
}

/** Exact match wins; otherwise the longest href that is a whole-segment prefix, so `/settings/staff/x` never lights `/settings`. */
export function activeHref(pathname: string, hrefs: string[]): string | null {
  if (hrefs.includes(pathname)) return pathname;
  let best: string | null = null;
  for (const href of hrefs) {
    if (pathname.startsWith(href + "/") && (best === null || href.length > best.length)) best = href;
  }
  return best;
}

const PREFERRED_TABS = ["/overview", "/guests", "/gifts"];
const FALLBACK_TABS = ["/schedule", "/rsvp", "/wedding", "/budget"];

export function bottomTabs(links: NavLink[]): { tabs: NavLink[]; more: NavLink[] } {
  const byHref = new Map(links.map((l) => [l.href, l]));
  const used = new Set<string>();
  const tabs: NavLink[] = [];
  for (const preferred of PREFERRED_TABS) {
    let pick = byHref.get(preferred);
    if (!pick || used.has(pick.href)) {
      const fallback = FALLBACK_TABS.find((h) => byHref.has(h) && !used.has(h) && !PREFERRED_TABS.includes(h));
      pick = fallback ? byHref.get(fallback) : undefined;
    }
    if (pick) {
      used.add(pick.href);
      tabs.push(pick);
    }
  }
  return { tabs, more: links.filter((l) => !used.has(l.href)) };
}
