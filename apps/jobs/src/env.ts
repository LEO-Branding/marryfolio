import type { JobDefinition } from "@app/core";
import { z } from "zod";
import { JobFailure } from "./run-job.js";

const required = z.string().min(1);
const databaseUrl = z.string().startsWith("postgresql://");
// Stripped once here so every link built from it is well formed.
const baseUrl = required.transform((v) => v.replace(/\/+$/, "")).pipe(required);
// Only "1" turns it on, as on the web side: "0" or any other value is "not set", so a value meant
// as "off" can neither fail the job at env load nor turn the rehearsal on.
const dryRun = z.preprocess((v) => (v === "1" ? v : undefined), z.literal("1").optional());
// An env file often carries `NAME=` lines; an empty value means "not set", not "invalid".
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === "" ? undefined : v), schema.optional());

const KNOWN: Record<string, z.ZodType> = {
  DATABASE_URL: databaseUrl,
  APP_BASE_URL: baseUrl,
  RESEND_API_KEY: optional(required),
  APP_MAIL_DRY_RUN: dryRun,
};

export const MAIL_JOB = "mail";

/** Jobs that send mail need a mailer, so their env gets the mail variables. */
export function usesMailer(job: Pick<JobDefinition, "name" | "env">): boolean {
  return job.name === MAIL_JOB || job.env.includes("RESEND_API_KEY");
}

// A JobFailure so the message (names only) survives error sanitizing.
export class JobEnvError extends JobFailure {
  constructor(job: string, names: string[]) {
    // Names only: values here are tokens and passwords.
    super(`app-job ${job}: missing or invalid environment variables: ${names.join(", ")}`);
    this.name = "JobEnvError";
  }
}

export function loadJobEnv(
  job: Pick<JobDefinition, "name" | "env">,
  env: Record<string, string | undefined> = process.env,
): Record<string, string | undefined> {
  const names = new Set(job.env);
  if (usesMailer(job)) {
    names.add("RESEND_API_KEY");
    names.add("APP_MAIL_DRY_RUN");
  }
  const shape: Record<string, z.ZodType> = {};
  for (const n of names) shape[n] = KNOWN[n] ?? required;
  const result = z
    .object(shape)
    .superRefine((v, ctx) => {
      const m = v as { RESEND_API_KEY?: string; APP_MAIL_DRY_RUN?: string };
      // Sending needs a way to send; the issue path names the variable to set.
      if (job.name === MAIL_JOB && !m.RESEND_API_KEY && m.APP_MAIL_DRY_RUN !== "1") {
        ctx.addIssue({ code: "custom", path: ["RESEND_API_KEY"], message: "required" });
      }
    })
    // Anyone can use a demo deployment, so it never sends, whatever key its env holds.
    .safeParse(env.APP_DEMO_DEPLOYMENT === "1" ? { ...env, APP_MAIL_DRY_RUN: "1" } : env);
  if (!result.success) {
    const bad = [...new Set(result.error.issues.map((i) => String(i.path[0])))];
    throw new JobEnvError(job.name, bad);
  }
  return result.data as Record<string, string | undefined>;
}
