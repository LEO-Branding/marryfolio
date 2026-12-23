import { createTranslator } from "next-intl";
import type { Locale } from "@app/shared/locale";
import { ja, vi } from "../../messages";

export type Messages = typeof vi;

const ALL: Record<Locale, Messages> = { vi, ja };

export function messagesFor(locale: Locale): Messages {
  return ALL[locale];
}

/**
 * Public route handlers (a guest has no locale cookie) must use this, never the request config.
 */
export function translatorFor(locale: Locale, namespace: keyof Messages) {
  return createTranslator({ locale, messages: messagesFor(locale), namespace });
}
