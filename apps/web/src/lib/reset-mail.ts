import type { Db } from "@app/db";
import { safeErr, type MailTemplates } from "@app/core";
import type { Locale } from "@app/shared/locale";

export type ResetMailDeps = {
  db: Db;
  templates: MailTemplates;
  mailDomain: string;
  appName: string;
  log: { error: (o: object, msg: string) => void };
  dispatch: (mailId: string) => Promise<unknown>;
  now?: () => Date;
  /** The requester's language (the forgot-password page's cookie). */
  locale: () => Promise<Locale>;
};

/**
 * Never throws and never waits for delivery: better-auth awaits this, and a response that is slower
 * for an existing account would reveal which emails are registered.
 */
export async function sendResetMail(
  deps: ResetMailDeps,
  { email, url }: { email: string; url: string },
): Promise<void> {
  try {
    const now = (deps.now ?? (() => new Date()))();
    // Floor to :00/:15/:30/:45 UTC.
    const bucket = `${now.toISOString().slice(0, 14)}${String(Math.floor(now.getUTCMinutes() / 15) * 15).padStart(2, "0")}`;
    // A reset link matters more than its language: a failed lookup is logged and the mail goes out in vi.
    const locale = await deps.locale().catch((err: unknown): Locale => {
      deps.log.error({ err: safeErr(err) }, "reset mail locale lookup failed");
      return "vi";
    });
    const row = await deps.templates.send(deps.db, {
      locale,
      tenantId: null,
      key: "core.resetPassword",
      to: email,
      // One reset mail per address per 15 minutes: caps mail-bombing a victim from distinct IPs, yet a
      // first mail that failed or landed in spam can be re-requested without waiting an hour.
      dedupeKey: `reset:${email.toLowerCase()}:${bucket}`,
      mailDomain: deps.mailDomain,
      vars: { appName: deps.appName, resetUrl: url },
    });
    if (row) deps.dispatch(row.id).catch((err) => deps.log.error({ err: safeErr(err) }, "reset mail dispatch failed"));
  } catch (err) {
    deps.log.error({ err: safeErr(err) }, "reset mail not queued");
  }
}
