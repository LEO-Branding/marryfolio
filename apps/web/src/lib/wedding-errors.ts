import type { ValidationError } from "@app/core";
import type { Locale } from "@app/shared/locale";
import type { ActionState } from "@/lib/action";
import { messagesFor } from "@/lib/i18n";

type ErrorKey = keyof ReturnType<typeof messagesFor>["wedding"]["errors"];

// The module's short issue codes, per path where the same code means different things.
function errorKey(path: string, code: string): ErrorKey {
  if (path === "slug") return code === "taken" ? "slug_taken" : "slug_invalid";
  const known: readonly string[] = ["required", "too_long", "unknown", "family_mismatch", "after_start", "no_template", "no_content", "no_events"];
  return known.includes(code) ? (code as ErrorKey) : "invalid";
}

/**
 * Localized form state for a wedding-module ValidationError: field errors keyed by the issue's full path
 * (`couple.groom.name`, `families.0.label`), first issue per path. Publish blockers have no field and become the
 * error line itself.
 */
export function weddingValidationState(err: ValidationError, locale: Locale): ActionState {
  const text = messagesFor(locale).wedding.errors;
  const blockers = err.issues.filter((i) => i.path === "publish").map((i) => text[errorKey(i.path, i.message)]);
  if (blockers.length > 0) return { ok: false, error: blockers.join(" ") };
  const fieldErrors: Record<string, string> = {};
  for (const issue of err.issues) {
    if (!Object.hasOwn(fieldErrors, issue.path)) fieldErrors[issue.path] = text[errorKey(issue.path, issue.message)];
  }
  return { ok: false, error: text.check, fieldErrors };
}
