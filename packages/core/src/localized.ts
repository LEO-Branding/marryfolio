// Labels a module declares (nav, exports, imports, mail templates). A per-locale record rather than message keys:
// modules cannot import the web app's message files, and a record keeps each label next to its definition.
import type { Locale } from "@app/shared/locale";

/** A plain string reads the same in every locale; a record must name every locale (the type enforces it). */
export type Localized = string | Readonly<Record<Locale, string>>;

/** Throws when a record lacks `locale` (only possible past the type, e.g. through a cast): never a blank label. */
export function localize(text: Localized, locale: Locale): string {
  if (typeof text === "string") return text;
  const value = text[locale];
  if (typeof value !== "string") throw new Error(`label has no ${locale} text: ${JSON.stringify(text)}`);
  return value;
}
