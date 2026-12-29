import { allJobs, assertEditionConfig, modules } from "@app/app-config";
import {
  createTelegramSender,
  validateJobDefinition,
  validateModules,
  type JobDefinition,
} from "@app/core";
import { createDb } from "@app/db";
import { MailError, type Mailer } from "@app/mail";
import { parseArgs, UsageError, USAGE } from "./args.js";
import { CLI_JOBS } from "./core-jobs.js";
import { loadJobEnv, usesMailer } from "./env.js";
import { mailerFromEnv } from "./mailer.js";
import { createJobLogger, describeError, JobFailure, runJob, safeErr } from "./run-job.js";

type Env = Record<string, string | undefined>;

/** CLI-only jobs plus the module registry; two jobs with one name would make `app-job <name>` ambiguous. */
export function resolveJobs(
  cli: readonly JobDefinition[] = CLI_JOBS,
  registry: readonly JobDefinition[] = allJobs(),
): JobDefinition[] {
  try {
    assertEditionConfig();
  } catch (err) {
    // Names variables only, so describeError may print it whole.
    throw new JobFailure(err instanceof Error ? err.message : String(err));
  }
  validateModules(modules);
  const jobs = [...cli, ...registry];
  for (const j of jobs) validateJobDefinition(j);
  const seen = new Set<string>();
  for (const j of jobs) {
    if (seen.has(j.name)) throw new Error(`duplicate job name: ${j.name}`);
    seen.add(j.name);
  }
  return jobs;
}

function crontabLines(jobs: readonly JobDefinition[], root: string): string[] {
  return jobs
    .filter((j) => j.schedule)
    .map(
      (j) =>
        `${j.schedule} cd ${root} && docker compose run --rm -T web app-job ${j.name} >> /var/log/wedplan-${j.name}.log 2>&1`,
    );
}

/**
 * Without a Telegram bot and chat the alert throws: runJob then logs "ops alert failed" and leaves
 * the row alerted:false, so the throttle cannot suppress the first alert once Telegram is set up.
 */
export function alertFromEnv(env: Env): (text: string) => Promise<void> {
  const botToken = env.TELEGRAM_BOT_TOKEN;
  const chatId = env.OPS_TELEGRAM_CHAT_ID;
  if (!botToken || !chatId) {
    return async () => {
      throw new JobFailure(
        "ops alert not configured: TELEGRAM_BOT_TOKEN or OPS_TELEGRAM_CHAT_ID not set",
      );
    };
  }
  const send = createTelegramSender({ botToken });
  return (text) => send(chatId, text);
}

/** Returns the process exit code: 0 ok, 1 failure, 2 usage. */
export async function main(
  argv: readonly string[],
  env: Env = process.env,
  alert: (text: string) => Promise<void> = alertFromEnv(env),
): Promise<number> {
  // pnpm 9 forwards the literal `--` from the root `job` script; drop exactly one.
  const forwarded = argv[0] === "--" ? argv.slice(1) : argv;
  let jobs: JobDefinition[];
  try {
    jobs = resolveJobs();
  } catch (err) {
    console.error(`app-job failed to start: ${describeError(err)}`);
    // No job_runs row can exist yet, so this alert is the only signal of a scheduled run that never started.
    try {
      await alert(`[${env.APP_SLUG ?? "app"}] app-job failed to start: ${describeError(err)}`);
    } catch (e) {
      createJobLogger().error({ err: safeErr(e) }, "ops alert failed");
    }
    return 1;
  }
  let args;
  try {
    args = parseArgs(forwarded, jobs);
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    console.error(`${err.message}\n${USAGE}`);
    return 2;
  }

  if (args.command === "list") {
    for (const j of jobs) console.log(`${j.name}\t${j.schedule ?? "manual"}\t${j.description}`);
    return 0;
  }
  if (args.command === "crontab") {
    for (const line of crontabLines(jobs, args.root)) console.log(line);
    return 0;
  }

  const { job, flags } = args;
  let handle: ReturnType<typeof createDb> | undefined;
  try {
    const parsed = loadJobEnv(job, env);
    handle = createDb(parsed.DATABASE_URL as string, { max: 2 });
    const db = handle.db;
    const log = createJobLogger();
    const jobEnv: NodeJS.ProcessEnv = { ...env };
    // Validated values win (e.g. APP_BASE_URL without trailing slashes).
    for (const [k, v] of Object.entries(parsed)) if (v !== undefined) jobEnv[k] = v;
    return await runJob(
      db,
      job.name,
      async () => {
        // Built inside the run: a key the mailer refuses becomes a recorded failed run with an alert.
        let mailer: Mailer | null = null;
        if (usesMailer(job)) {
          try {
            mailer = mailerFromEnv(parsed, (line) => log.info(line));
          } catch (err) {
            if (!job.optionalMailer || !(err instanceof MailError)) throw err;
            log.warn(`[mail] mailer not built (${err.kind}:${err.detail ?? "none"}); continuing without mail`);
          }
        }
        return job.run({ db, log, env: jobEnv, mailer, now: () => new Date() }, flags);
      },
      alert,
      log,
    );
  } catch (err) {
    createJobLogger().error({ command: job.name, err: safeErr(err) }, "app-job failed");
    const message = describeError(err);
    console.error(`app-job ${job.name} failed: ${message}`);
    // Reached only when runJob never ran (bad env, DB handle): no job_runs row exists, so this alert
    // is the only signal. Telegram needs no database.
    try {
      await alert(`[${env.APP_SLUG ?? "app"}] job ${job.name} failed before it started: ${message}`);
    } catch (e) {
      createJobLogger().error({ command: job.name, err: safeErr(e) }, "ops alert failed");
    }
    return 1;
  } finally {
    await handle?.sql.end({ timeout: 5 });
  }
}
