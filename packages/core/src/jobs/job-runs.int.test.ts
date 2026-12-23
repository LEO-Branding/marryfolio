import { randomUUID } from "node:crypto";
import { eq, schema } from "@app/db";
import { afterAll, describe, expect, it } from "vitest";
import { closeTestDb, testDb } from "../test/db.js";
import {
  finishJobRun,
  hasRecentAlertedFailure,
  lastOkRunStart,
  lastRuns,
  markJobRunAlerted,
  startJobRun,
} from "./job-runs.js";

const db = testDb();
afterAll(closeTestDb);

// job_runs is global, so every test owns a unique job name.
const jobName = () => `test-${randomUUID()}`;

describe("job runs", () => {
  it("returns a row for a job that never ran", async () => {
    const job = jobName();
    expect(await lastRuns(db, [job])).toEqual([
      { job, lastOkAt: null, lastStatus: null, lastError: null },
    ]);
  });

  it("a running row is not a success yet", async () => {
    const job = jobName();
    await startJobRun(db, job);
    const [row] = await lastRuns(db, [job]);
    expect(row).toEqual({ job, lastOkAt: null, lastStatus: "running", lastError: null });
  });

  it("lastOkAt survives a later failure; status and error come from the latest run", async () => {
    const job = jobName();
    const ok = await startJobRun(db, job);
    await finishJobRun(db, ok, { status: "ok", summary: { n: 1 } });
    const bad = await startJobRun(db, job);
    await finishJobRun(db, bad, { status: "failed", error: "boom" });
    const [row] = await lastRuns(db, [job]);
    expect(row?.lastOkAt).toBeInstanceOf(Date);
    expect(row?.lastStatus).toBe("failed");
    expect(row?.lastError).toBe("boom");
  });

  it("answers several jobs in one call, in the requested order", async () => {
    const a = jobName();
    const b = jobName();
    const id = await startJobRun(db, b);
    await finishJobRun(db, id, { status: "ok" });
    const rows = await lastRuns(db, [a, b]);
    expect(rows.map((r) => r.job)).toEqual([a, b]);
    expect(rows[0]?.lastStatus).toBeNull();
    expect(rows[1]?.lastStatus).toBe("ok");
  });

  it("refuses to finish a run that does not exist or already finished", async () => {
    await expect(finishJobRun(db, randomUUID(), { status: "ok" })).rejects.toThrow();
    const id = await startJobRun(db, jobName());
    await finishJobRun(db, id, { status: "ok" });
    await expect(finishJobRun(db, id, { status: "failed", error: "x" })).rejects.toThrow();
  });
});

describe("lastOkRunStart", () => {
  it("is null until a run succeeds, then the start of the latest successful run", async () => {
    const job = jobName();
    expect(await lastOkRunStart(db, job)).toBeNull();
    const failed = await startJobRun(db, job);
    await finishJobRun(db, failed, { status: "failed", error: "x" });
    expect(await lastOkRunStart(db, job)).toBeNull();
    const ok = await startJobRun(db, job);
    await finishJobRun(db, ok, { status: "ok" });
    await startJobRun(db, job);
    const [row] = await db.select().from(schema.jobRuns).where(eq(schema.jobRuns.id, ok));
    expect(await lastOkRunStart(db, job)).toEqual(row!.startedAt);
  });
});

describe("alert throttle", () => {
  async function failAndAlert(job: string, error: string) {
    const id = await startJobRun(db, job);
    await finishJobRun(db, id, { status: "failed", error });
    await markJobRunAlerted(db, id);
  }

  it("throttles the same error while the alerted failure is still the latest outcome", async () => {
    const job = jobName();
    await failAndAlert(job, "boom");
    expect(await hasRecentAlertedFailure(db, job, "boom", 6)).toBe(true);
  });

  it("a success after the alerted failure resets the throttle", async () => {
    const job = jobName();
    await failAndAlert(job, "boom");
    const ok = await startJobRun(db, job);
    await finishJobRun(db, ok, { status: "ok" });
    expect(await hasRecentAlertedFailure(db, job, "boom", 6)).toBe(false);
  });

  it("an alerted failure after the success throttles again", async () => {
    const job = jobName();
    await failAndAlert(job, "boom");
    const ok = await startJobRun(db, job);
    await finishJobRun(db, ok, { status: "ok" });
    await failAndAlert(job, "boom");
    expect(await hasRecentAlertedFailure(db, job, "boom", 6)).toBe(true);
  });
});
