import { allJobs } from "@app/app-config";
import { jobHealth, type JobDefinition } from "@app/core";

export type JobState = "ok" | "stale" | "never";

export type JobPanelRow = {
  job: string;
  label: string;
  state: JobState;
  lastOkAt: Date | null;
  lastError: string | null;
};

export type LastRun = {
  job: string;
  lastOkAt: Date | null;
  lastStatus: string | null;
  lastError: string | null;
};

type PanelJob = Pick<JobDefinition, "name" | "description" | "schedule">;

// A minute-step schedule (every N minutes) must succeed within the hour; anything slower gets two days of slack.
export function maxAgeHours(schedule: string): number {
  const minute = schedule.trim().split(/\s+/)[0] ?? "";
  return minute.startsWith("*/") ? 1 : 48;
}

/** Only scheduled jobs: a job without a schedule never runs on its own, so "never ran" is not a fault. */
export function panelJobs(jobs: readonly PanelJob[] = allJobs()): Array<PanelJob & { schedule: string }> {
  return jobs.filter((j): j is PanelJob & { schedule: string } => Boolean(j.schedule));
}

/** One row per scheduled job, even for a job that never ran: a silent dead cron must show up. */
export function jobPanelRows(
  runs: readonly LastRun[],
  now: Date,
  jobs: readonly PanelJob[] = allJobs(),
): JobPanelRow[] {
  return panelJobs(jobs).map((job) => {
    const run = runs.find((r) => r.job === job.name);
    const lastOkAt = run?.lastOkAt ?? null;
    return {
      job: job.name,
      label: job.description,
      state: jobHealth(lastOkAt, now, maxAgeHours(job.schedule)),
      lastOkAt,
      lastError: run?.lastError ?? null,
    };
  });
}
