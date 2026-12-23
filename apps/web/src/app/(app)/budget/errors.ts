import type { ValidationError } from "@app/core";
import type { Locale } from "@app/shared/locale";
import type { ActionState } from "@/lib/action";
import { messagesFor } from "@/lib/i18n";

type ErrorKey = "required" | "too_long" | "invalid" | "taken" | "not_empty";

const KNOWN: readonly string[] = ["required", "too_long", "taken", "not_empty"];
const errorKey = (code: string): ErrorKey => (KNOWN.includes(code) ? (code as ErrorKey) : "invalid");

/** Localized form state for a budget ValidationError: field errors keyed by issue path, first issue per path. */
export function budgetValidationState(err: ValidationError, locale: Locale): ActionState {
  const text = messagesFor(locale).budget.errors;
  const fieldErrors: Record<string, string> = {};
  for (const issue of err.issues) {
    if (!Object.hasOwn(fieldErrors, issue.path)) fieldErrors[issue.path] = text[errorKey(issue.message)];
  }
  // A delete form has no fields to point at: its only issue is the message itself, not a generic "check the fields".
  const only = err.issues.length > 0 && err.issues.every((i) => i.message === "not_empty");
  return { ok: false, error: only ? text.not_empty : text.check, fieldErrors };
}
