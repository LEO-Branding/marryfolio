import type { MailDeps } from "@app/core";
import type { Db } from "@app/db";
import { createDryRunMailer, createResendMailer, MailError, type Mailer } from "@app/mail";
import type { Logger } from "@app/shared/logger";

/**
 * Dry-run wins over a key so a rehearsal can never reach the network by accident. loadJobEnv turns it on for every
 * demo deployment.
 */
export function mailerFromEnv(
  e: { RESEND_API_KEY?: string; APP_MAIL_DRY_RUN?: string },
  log?: (line: string) => void,
): Mailer | null {
  if (e.APP_MAIL_DRY_RUN === "1") {
    log?.(
      `[mail] APP_MAIL_DRY_RUN=1: nothing is sent${e.RESEND_API_KEY ? " (RESEND_API_KEY ignored)" : ""}`,
    );
    return createDryRunMailer(log ? { log } : {});
  }
  if (e.RESEND_API_KEY) {
    const warn = log ?? ((line: string) => console.warn(line));
    return createResendMailer({
      apiKey: e.RESEND_API_KEY,
      // A new Resend event otherwise reads as "pending" forever; JSON keeps it to one log line.
      onUnknownEvent: (event) =>
        warn(`[mail] unknown Resend last_event ${JSON.stringify(event.slice(0, 64))}`),
    });
  }
  return null;
}

/**
 * Mail deps for a job that sends mail only when configured. A key the mailer refuses logs the
 * variable name (never the value) and yields null, so the job runs without mail.
 */
export function mailDepsFromEnv(
  db: Db,
  log: Logger,
  env: { RESEND_API_KEY?: string; APP_MAIL_DRY_RUN?: string } = process.env,
): MailDeps | null {
  let mailer: Mailer | null;
  try {
    mailer = mailerFromEnv(env, (line) => log.info(line));
  } catch (err) {
    if (!(err instanceof MailError)) throw err;
    log.warn(`[mail] RESEND_API_KEY rejected (${err.kind}:${err.detail ?? "none"})`);
    return null;
  }
  return mailer ? { db, mailer, log, now: () => new Date() } : null;
}
