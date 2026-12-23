import { createLogger, type Logger } from "@app/shared/logger";
import {
  errorText,
  finalFailedOf,
  finishJobRun,
  hasRecentAlertedFailure,
  jobSummaryOf,
  MailFinalFailedError,
  markJobRunAlerted,
  safeErr,
  startJobRun,
  TelegramError,
} from "@app/core";
import type { Db } from "@app/db";

/** A failure whose message was written by us and is safe to store and send. */
export class JobFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = "JobFailure";
  }
}

// Shared with apps/web; re-exported so job modules keep one import site.
export { safeErr };
export type JobLogger = Pick<Logger, "error" | "info" | "warn">;

export function createJobLogger(): Logger {
  return createLogger({
    version: process.env.APP_VERSION ?? "dev",
    sha: process.env.GIT_SHA ?? "local",
    name: "app-job",
  });
}

// A job failing every 15 minutes would flood the ops chat; people then mute it and miss the one
// alert that matters. The run row still goes red each time, so /admin/ops stays accurate.
export const OPS_ALERT_THROTTLE_HOURS = 6;

const MAX_TEXT = 1000;

// job_runs.error and the ops alert must never carry SQL, params or driver text.
export function describeError(err: unknown): string {
  let text: string;
  if (err instanceof JobFailure || err instanceof TelegramError || err instanceof MailFinalFailedError) text = err.message;
  else if (err instanceof AggregateError) text = err.errors.map(describeError).join("; ");
  else text = errorText(err, "");
  const cleanup = (err as { cleanupError?: unknown } | null)?.cleanupError;
  if (cleanup !== undefined) text += `; cleanup failed: ${describeError(cleanup)}`;
  return text.slice(0, MAX_TEXT);
}

export async function runJob(
  db: Db,
  name: string,
  fn: () => Promise<unknown>,
  alert: (text: string) => Promise<void>,
  logger: JobLogger = createJobLogger(),
): Promise<number> {
  let runId: string | undefined;
  try {
    runId = await startJobRun(db, name);
    const summary = await fn();
    await finishJobRun(db, runId, { status: "ok", summary: summary ?? null });
    return 0;
  } catch (err) {
    // The stored/alerted text is sanitized; the log is where the full cause lives.
    // A partly failed job attaches what it did finish; keep it next to the failure.
    const summary = {
      ...jobSummaryOf(err),
      ...(finalFailedOf(err) > 0 ? { finalFailed: finalFailedOf(err) } : {}),
      alerted: false,
    };
    logger.error({ job: name, summary, err: safeErr(err) }, "job failed");
    const message = describeError(err);
    // Decided before this run is recorded, so the lookup can only see earlier runs.
    let throttled = false;
    try {
      throttled = await hasRecentAlertedFailure(db, name, message, OPS_ALERT_THROTTLE_HOURS);
    } catch (e) {
      // An unknown history must not hide a failure: alert.
      logger.error({ job: name, err: safeErr(e) }, "could not check alert throttle");
    }
    if (runId !== undefined) {
      try {
        await finishJobRun(db, runId, {
          status: "failed",
          error: message,
          summary,
        });
      } catch (e) {
        logger.error({ job: name, err: safeErr(e) }, "could not record the failed run");
      }
    }
    if (throttled) {
      logger.info({ job: name }, "ops alert throttled");
      return 1;
    }
    try {
      await alert(`[${process.env.APP_SLUG ?? "app"}] job ${name} failed: ${message}`);
      if (runId !== undefined) await markJobRunAlerted(db, runId);
    } catch (e) {
      logger.error({ job: name, err: safeErr(e) }, "ops alert failed");
    }
    return 1;
  }
}
