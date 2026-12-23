import { createDryRunMailer, createResendMailer, type Mailer } from "@app/mail";
import { ConfigError } from "./config-error";

type EnvSource = Record<string, string | undefined>;

// Same shape as apps/jobs/src/env.ts: it is compared against the sender address and the DNS records.
const MAIL_DOMAIN_RE =
  /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/** Null only when unset or blank; a malformed value is a deployment mistake and must not look like "unset". */
export function optionalMailDomain(env: EnvSource = process.env): string | null {
  const v = env.APP_MAIL_DOMAIN;
  if (v === undefined || v === "") return null;
  // The value is never echoed: ConfigError names the variable only.
  if (!MAIL_DOMAIN_RE.test(v)) {
    throw new ConfigError(
      "APP_MAIL_DOMAIN",
      "must be a lowercase hostname such as mail.example.com",
    );
  }
  return v;
}

export function requireMailDomain(env: EnvSource = process.env): string {
  const domain = optionalMailDomain(env);
  if (domain === null) throw new ConfigError("APP_MAIL_DOMAIN", "is not set");
  return domain;
}

/**
 * Only "1" turns it on; "" (as the env template renders an unset value) or anything else is off. A demo deployment is
 * always dry-run, whatever key its env holds: anyone can use it.
 */
export function mailDryRun(env: EnvSource = process.env): boolean {
  return env.APP_MAIL_DRY_RUN === "1" || env.APP_DEMO_DEPLOYMENT === "1";
}

// Read lazily, not through loadEnv: build and CI run without these. Mirrors mailerFromEnv in apps/jobs.
export function requireMailer(env: EnvSource = process.env): Mailer {
  // Dry-run wins over a key so a rehearsal can never reach the network by accident.
  if (mailDryRun(env)) return createDryRunMailer();
  if (env.RESEND_API_KEY) {
    return createResendMailer({ apiKey: env.RESEND_API_KEY, onUnknownEvent: warnUnknownEvent });
  }
  throw new ConfigError("RESEND_API_KEY", "is not set (and APP_MAIL_DRY_RUN is not 1)");
}

/**
 * "unconfigured" when password-reset mail cannot work: domain unset or malformed, or no mailer
 * (no RESEND_API_KEY and not dry-run). Never throws and never echoes a value.
 */
export function mailConfigStatus(env: EnvSource = process.env): "ok" | "unconfigured" {
  try {
    if (optionalMailDomain(env) === null) return "unconfigured";
  } catch {
    return "unconfigured";
  }
  return mailDryRun(env) || env.RESEND_API_KEY ? "ok" : "unconfigured";
}

/** A new Resend event otherwise reads as "pending" forever; JSON keeps it to one log line. */
export function warnUnknownEvent(event: string): void {
  console.warn(`[mail] unknown Resend last_event ${JSON.stringify(event.slice(0, 64))}`);
}
