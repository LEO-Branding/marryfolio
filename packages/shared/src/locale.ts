export const LOCALES = ["vi", "ja"] as const;
export type Locale = (typeof LOCALES)[number];

export function isLocale(x: unknown): x is Locale {
  return typeof x === "string" && (LOCALES as readonly string[]).includes(x);
}

/** First supported candidate, else `fallback`. */
export function pickLocale(candidates: (string | null | undefined)[], fallback: Locale): Locale {
  return candidates.find(isLocale) ?? fallback;
}
