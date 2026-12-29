import type { Locale } from "@app/shared/locale";

// The parts of the interface an edition may add to. This is the community edition, which adds nothing.

export type EditionLink = { href: string; label: (locale: Locale) => string };

export const extraNav: (can: (action: string) => boolean) => EditionLink[] = () => [];

export const extraPlatformTabs: readonly EditionLink[] = [];

export const extraLegalSections: (
  page: "terms" | "privacy" | "operator",
  locale: Locale,
) => { title: string; body: string }[] = () => [];

/** The label of an audit action the app itself does not know; null for any other code. */
export const extraAuditLabel: (action: string, locale: Locale) => string | null = () => null;

/** The audit actions an edition adds to the audit page's filter. */
export const extraAuditFilter: () => readonly string[] = () => [];

/** Where a workspace gets a feature its plan lacks; null when there is nowhere to go. */
export function upgradeHref(): string | null {
  return null;
}
