import type { Locale } from "@app/shared/locale";

/** The personal line on a guest's invitation; a non-blank `override` replaces it entirely. */
export function composeGreeting(locale: Locale, honorific: string, name: string, override: string | null): string {
  const custom = override?.trim();
  if (custom) return custom;
  const h = honorific.trim();
  const n = name.trim();
  if (locale === "ja") return h === "gokazoku" ? `${n} 様 ご家族様` : `${n} 様`;
  if (h === "gia_dinh") return `Trân trọng kính mời ${n} và gia đình`;
  return ["Trân trọng kính mời", h, n].filter((part) => part !== "").join(" ");
}
