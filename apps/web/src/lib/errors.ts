import {
  ForbiddenError,
  InvalidSettingsError,
  InvalidStateError,
  NotFoundError,
  ValidationError,
  safeErr,
  type INVALID_STATE_REASONS,
} from "@app/core";
import { MailError } from "@app/mail";
import type { Locale } from "@app/shared/locale";
import { ConfigError } from "@/lib/config-error";
import { DemoRefusal } from "@/lib/demo-mode";
import { messagesFor, translatorFor } from "@/lib/i18n";
import { logger } from "@/lib/server";

// Typecheck fails until a reason added in @app/core has a message (both locales share the vi shape).
// Reasons a module adds on its own are not listed and fall back to the generic message.
type InvalidStateText = Record<(typeof INVALID_STATE_REASONS)[number], string>;
messagesFor("vi").errors.invalidState satisfies InvalidStateText;

export function errorMessage(err: unknown, locale: Locale): string {
  const text = messagesFor(locale).errors;
  // The key comes from user input (an unknown patch key), so `constructor` must not hit the prototype.
  if (err instanceof InvalidSettingsError)
    return Object.hasOwn(text.settings, err.key) ? text.settings[err.key as keyof typeof text.settings] : text.invalidSettings;
  if (err instanceof InvalidStateError)
    return Object.hasOwn(text.invalidState, err.code)
      ? text.invalidState[err.code as keyof typeof text.invalidState]
      : text.generic;
  if (err instanceof DemoRefusal) return text.demo[err.reason];
  if (err instanceof ForbiddenError) return err.code === "feature_not_in_plan" ? text.featureNotInPlan : text.forbidden;
  if (err instanceof NotFoundError) return text.notFound;
  if (err instanceof ValidationError) return text.check;
  // Variable names are not secrets; a missing one is something the admin must be told to fix.
  // Only the name is logged, never the problem text, so a bad value cannot reach the logs.
  if (err instanceof ConfigError) {
    logger.warn({ variable: err.variable }, "server configuration problem");
    return translatorFor(locale, "errors")("config", { variable: err.variable });
  }
  // Fixed text per kind: a MailError message can sit next to request data, so it is never shown.
  if (err instanceof MailError) return text.mail[err.kind];
  // Raw errors may carry SQL and bound params (ciphertext, PII): log the projection, show nothing.
  logger.error({ err: safeErr(err) }, "unhandled error in web layer");
  return text.generic;
}
