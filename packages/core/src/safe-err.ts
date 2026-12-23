import { MailError } from "@app/mail";
import { TelegramError } from "./notify/telegram.js";
import { AppError, InvalidSettingsError } from "./errors.js";

const PARAMS_MARK = "\nparams:";

export interface SafeErr {
  name: string;
  message: string;
  stack?: string;
  code?: string;
  detail?: string;
  constraint?: string;
  cause?: SafeErr | { value: string };
  cleanupError?: SafeErr | { value: string };
}

/**
 * Log projection of an error: full message, stack, cause chain and cleanupError, but never query params
 * (drizzle appends them after "params:", and they can hold ciphertext) nor any other property.
 */
export function safeErr(err: unknown, depth = 0): SafeErr | { value: string } {
  if (!(err instanceof Error)) return { value: typeof err };
  const e = err as Error & {
    code?: unknown;
    detail?: unknown;
    constraint?: unknown;
    cleanupError?: unknown;
  };
  const cut = (s: string) => {
    const i = s.indexOf(PARAMS_MARK);
    return i === -1 ? s : s.slice(0, i);
  };
  const message = cut(e.message);
  const out: SafeErr = { name: e.name, message };
  // The stack embeds the message, so the params tail must be cut there too, keeping the frames.
  if (e.stack) out.stack = e.stack.replace(e.message, () => message);
  if (typeof e.code === "string") out.code = e.code;
  if (typeof e.detail === "string") out.detail = e.detail;
  if (typeof e.constraint === "string") out.constraint = e.constraint;
  if (e.cause !== undefined && depth < 2) out.cause = safeErr(e.cause, depth + 1);
  // Set where a rollback after a failure itself failed; the leftover state is only visible here.
  if (e.cleanupError !== undefined && depth < 2) {
    out.cleanupError = safeErr(e.cleanupError, depth + 1);
  }
  return out;
}

const MAX_ERROR_LEN = 500;

export function pgCodeSuffix(err: unknown): string {
  for (let e: unknown = err, depth = 0; e && typeof e === "object" && depth < 4; depth++) {
    const { code, cause } = e as { code?: unknown; cause?: unknown };
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return ` (pg ${code})`;
    // Network errno (ECONNREFUSED, ETIMEDOUT...) is the only clue to why a connection failed.
    if (typeof code === "string" && /^[A-Z][A-Z_]{2,}$/.test(code)) return ` (${code})`;
    e = cause;
  }
  return "";
}

// Lands in last_error (shown in the browser) and in Telegram: never SQL, params or driver text.
export function errorText(err: unknown, fallbackPrefix = "job failed: "): string {
  // The key names which setting failed; the code alone would leave job_runs and alerts uninformative.
  if (err instanceof InvalidSettingsError) return `${err.code}: ${err.key}`;
  if (err instanceof AppError) return err.code;
  // Kind and status tell a revoked key, a rate limit and an outage apart; the message is not needed.
  // Without a status, `detail` (identifier-shaped name/code, or a fixed tag) says what failed.
  if (err instanceof MailError) {
    return `mail ${err.kind}:${err.status ?? err.detail ?? "network"}`;
  }
  // Carries fixed or Telegram-provided text, never a token, key or blob.
  if (err instanceof TelegramError) {
    return err.message.slice(0, MAX_ERROR_LEN);
  }
  const name = err instanceof Error && /^[A-Za-z0-9_]+$/.test(err.name) ? err.name : "Error";
  return `${fallbackPrefix}${name}${pgCodeSuffix(err)}`;
}
