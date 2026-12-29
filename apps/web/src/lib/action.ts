import { headers } from "next/headers";
import { unstable_rethrow } from "next/navigation";
import type { z } from "zod";
import { asPlatformActor, safeErr, ValidationError, type PlatformActor } from "@app/core";
import type { Locale } from "@app/shared/locale";
import { requirePlatformAdmin } from "@/lib/admin-guard";
import { appLocale, requestLocale } from "@/lib/app-locale";
import { getContext, type WebContext } from "@/lib/context";
import { createDemoLimiter, DEMO_LIMITS, demoMode, DemoRefusal } from "@/lib/demo-mode";
import { errorMessage } from "@/lib/errors";
import { messagesFor, translatorFor } from "@/lib/i18n";
import { db, logger } from "@/lib/server";

/** How a form colours `notice`; without one it reports success. */
export type NoticeTone = "warning" | "destructive";

export type ActionState =
  | null
  | { ok: true; message?: string; notice?: string; noticeTone?: NoticeTone; headline?: string }
  | {
      ok: false;
      error: string;
      fieldErrors?: Record<string, string>;
      link?: { href: string; label: string };
    };

const UNKNOWN_PLACEHOLDER = "unknown placeholder: ";

/**
 * A schema message that names an `errors.fields` key is translated; any other message is shown as written (schemas
 * that build their messages from a translator already pass localized text).
 */
export function schemaFailure(error: z.ZodError, locale: Locale): ActionState {
  const text = messagesFor(locale).errors;
  const fieldErrors: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "");
    if (!key || key in fieldErrors) continue;
    fieldErrors[key] = Object.hasOwn(text.fields, issue.message)
      ? text.fields[issue.message as keyof typeof text.fields]
      : issue.message;
  }
  return { ok: false, error: text.check, fieldErrors };
}

/** `notice` rides along with the message for text that is not the result itself (e.g. "mail skipped"). */
export type ActionSuccess =
  | string
  | { message: string; notice?: string; noticeTone?: NoticeTone; headline?: string }
  | void;

export type RunOptions = {
  /** Turns a domain ValidationError into the form's state (localized, full-path field keys) instead of the default. */
  onValidationError?: (err: ValidationError) => ActionState;
  /** Set on an action visitors of the public demo may use; a demo deployment refuses every other one. */
  demo?: "open";
};

// Not left to the proxy: an action can be posted to a page path its matcher skips (one ending in .png).
const demoAllows = createDemoLimiter(DEMO_LIMITS.write);

/** The gate of a demo deployment, run before the session or the database is touched; null = go on. */
export async function demoRefusal(open: boolean, localeOf: () => Promise<Locale>): Promise<ActionState> {
  if (!demoMode()) return null;
  if (open && demoAllows(await headers())) return null;
  return { ok: false, error: errorMessage(new DemoRefusal(open ? "busy" : "blocked"), await wordingLocale(localeOf)) };
}

/**
 * Resolved only to word a failure. The workspace locale can need a DB read; if that fails too, the user still
 * gets an error state (in the request locale) instead of an unhandled exception.
 */
async function wordingLocale(localeOf: () => Promise<Locale>): Promise<Locale> {
  try {
    return await localeOf();
  } catch (err) {
    unstable_rethrow(err);
    logger.error({ err: safeErr(err) }, "action locale lookup failed");
    return requestLocale();
  }
}

async function run<S extends z.ZodType>(
  schema: S,
  formData: FormData,
  exec: (input: z.infer<S>) => Promise<ActionSuccess>,
  localeOf: () => Promise<Locale>,
  opts: RunOptions = {},
): Promise<ActionState> {
  const failureLocale = () => wordingLocale(localeOf);
  const parsed = schema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return schemaFailure(parsed.error, await failureLocale());
  try {
    const done = await exec(parsed.data);
    if (typeof done === "object") return { ok: true, ...done };
    return done ? { ok: true, message: done } : { ok: true };
  } catch (err) {
    // redirect()/notFound() are control flow thrown as errors; swallowing them breaks navigation.
    unstable_rethrow(err);
    if (err instanceof ValidationError && opts.onValidationError) return opts.onValidationError(err);
    const locale = await failureLocale();
    // A domain-level validation failure (e.g. a module's own settings schema) points at fields like a form schema would.
    if (err instanceof ValidationError) {
      const fieldErrors: Record<string, string> = {};
      const unknown: Record<string, string[]> = {};
      for (const issue of err.issues) {
        const key = issue.path.split(".")[0] ?? "";
        if (!key) continue;
        // Mail template saves name the placeholders the admin must remove.
        const name = issue.message.startsWith(UNKNOWN_PLACEHOLDER) ? issue.message.slice(UNKNOWN_PLACEHOLDER.length) : null;
        if (name !== null) (unknown[key] ??= []).push(name);
        else if (!(key in fieldErrors)) fieldErrors[key] = messagesFor(locale).errors.invalidValue;
      }
      const t = translatorFor(locale, "errors");
      for (const [key, names] of Object.entries(unknown)) {
        fieldErrors[key] = t("unknownPlaceholders", { names: names.map((n) => `{{${n}}}`).join(", ") });
      }
      return { ok: false, error: errorMessage(err, locale), fieldErrors };
    }
    return { ok: false, error: errorMessage(err, locale) };
  }
}

/** For actions that run before sign-in (the invite form); everything else uses runAction. */
export async function runPublicAction<S extends z.ZodType>(
  schema: S,
  formData: FormData,
  fn: (input: z.infer<S>) => Promise<ActionSuccess>,
): Promise<ActionState> {
  return (await demoRefusal(false, requestLocale)) ?? run(schema, formData, fn, requestLocale);
}

export async function runAction<S extends z.ZodType>(
  schema: S,
  formData: FormData,
  fn: (input: z.infer<S>, ctx: WebContext) => Promise<ActionSuccess>,
  opts?: RunOptions,
): Promise<ActionState> {
  const refused = await demoRefusal(opts?.demo === "open", appLocale);
  if (refused) return refused;
  // getContext redirects (no session / no membership); that must escape, not become an error state.
  const ctx = await getContext();
  return run(schema, formData, (input) => fn(input, ctx), appLocale, opts);
}

/**
 * For the (platform) area: platform admins usually hold no membership, so there is no tenant context.
 * The session guard redirects; asPlatformActor then re-checks role and ban against the DB inside the
 * action, so a revoked or banned admin gets an error message instead of a stale session's reach.
 */
export async function runPlatformAction<S extends z.ZodType>(
  schema: S,
  formData: FormData,
  fn: (input: z.infer<S>, actor: PlatformActor) => Promise<ActionSuccess>,
): Promise<ActionState> {
  const refused = await demoRefusal(false, requestLocale);
  if (refused) return refused;
  const { userId } = await requirePlatformAdmin();
  return run(schema, formData, async (input) => fn(input, await asPlatformActor(db, userId)), requestLocale);
}
