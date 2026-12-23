import { allNav } from "@app/app-config";
import { localize, type TenantContext } from "@app/core";
import type { Locale } from "@app/shared/locale";

export type NavLink = { href: string; label: string };

/** Registry nav the role may use, labels in `locale`; `policy.can` throws for a role a vertical removed (fail closed). */
export function navFor(ctx: Pick<TenantContext, "role" | "policy">, locale: Locale): NavLink[] {
  return allNav()
    .filter((item) => ctx.policy.can(ctx.role, item.action))
    .map((item) => ({ href: item.href, label: localize(item.label, locale) }));
}
