"use client";
import { usePathname } from "next/navigation";
import { activeHref } from "@/lib/nav-meta";
import type { NavLink } from "@/lib/nav";

// A <p>, not a heading: each page keeps its single PageHeader <h1>.
export function PageTitle({ links }: { links: NavLink[] }) {
  const pathname = usePathname();
  const href = activeHref(pathname, links.map((l) => l.href));
  const label = links.find((l) => l.href === href)?.label;
  if (!label) return null;
  return <p className="hidden min-w-0 truncate text-sm font-medium text-muted-foreground lg:block">{label}</p>;
}
