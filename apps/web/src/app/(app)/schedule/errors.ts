import type { ValidationError } from "@app/core";
import type { Locale } from "@app/shared/locale";
import type { ActionState } from "@/lib/action";
import { messagesFor } from "@/lib/i18n";

type ErrorKey = "required" | "too_long" | "invalid" | "before_start";

const KNOWN: readonly string[] = ["required", "too_long", "before_start"];
const errorKey = (code: string): ErrorKey => (KNOWN.includes(code) ? (code as ErrorKey) : "invalid");

/** Localized form state for a schedule ValidationError: field errors keyed by issue path, first issue per path. */
export function scheduleValidationState(err: ValidationError, locale: Locale): ActionState {
  const text = messagesFor(locale).schedule.errors;
  const fieldErrors: Record<string, string> = {};
  for (const issue of err.issues) {
    if (!Object.hasOwn(fieldErrors, issue.path)) fieldErrors[issue.path] = text[errorKey(issue.message)];
  }
  return { ok: false, error: text.check, fieldErrors };
}
