import { describe, expect, it } from "vitest";
import { allJobs } from "@app/app-config";
import { jobPanelRows, maxAgeHours } from "./job-panel";

const now = new Date("2026-10-12T10:00:00Z");
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);
const run = (job: string, h: number | null, lastError: string | null = null) => ({
  job,
  lastOkAt: h === null ? null : hoursAgo(h),
  lastStatus: "ok",
  lastError,
});

describe("maxAgeHours", () => {
  it("is 1 for minute-step schedules and 48 for daily ones", () => {
    expect(maxAgeHours("*/5 * * * *")).toBe(1);
    expect(maxAgeHours("0 1 * * *")).toBe(48);
  });
});

describe("jobPanelRows", () => {
  it("lists every scheduled registry job as never when nothing ever ran", () => {
    const rows = jobPanelRows([], now);
    const scheduled = allJobs().filter((j) => j.schedule);
    expect(rows.map((r) => [r.job, r.state, r.lastOkAt, r.lastError])).toEqual(
      scheduled.map((j) => [j.name, "never", null, null]),
    );
    expect(rows.map((r) => r.label)).toEqual(scheduled.map((j) => j.description));
  });

  it("does not show a job without a schedule", () => {
    const jobs = [
      { name: "cron", description: "Cron job", schedule: "0 1 * * *" },
      { name: "manual", description: "Manual only" },
    ];
    expect(jobPanelRows([], now, jobs).map((r) => r.job)).toEqual(["cron"]);
  });

  it("uses the per-schedule max age: a */5 job is stale after 1 h, a daily job after 48 h", () => {
    const jobs = [
      { name: "fast", description: "Fast", schedule: "*/5 * * * *" },
      { name: "daily", description: "Daily", schedule: "0 1 * * *" },
    ];
    const rows = jobPanelRows([run("fast", 2), run("daily", 47)], now, jobs);
    expect(rows.map((r) => [r.job, r.state])).toEqual([
      ["fast", "stale"],
      ["daily", "ok"],
    ]);
    const old = jobPanelRows([run("daily", 49)], now, jobs);
    expect(old.find((r) => r.job === "daily")?.state).toBe("stale");
  });

  it("keeps the last error of a later failure next to a recent success", () => {
    const jobs = [{ name: "fast", description: "Fast", schedule: "*/5 * * * *" }];
    const [row] = jobPanelRows([run("fast", 0.5, "boom")], now, jobs);
    expect(row).toMatchObject({ state: "ok", lastError: "boom" });
  });
});
