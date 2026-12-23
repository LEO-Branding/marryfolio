import { randomUUID } from "node:crypto";
import { InvalidStateError, MailFinalFailedError, withFinalFailed, withJobSummary } from "@app/core";
import { eq, schema, sql } from "@app/db";
import { afterAll, describe, expect, it, vi } from "vitest";
import { alertFromEnv } from "./main.js";
import { describeError, JobFailure, runJob, safeErr } from "./run-job.js";
import { closeTestDb, testDb } from "./test/db.js";

const db = testDb();
afterAll(closeTestDb);

const quiet = () => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn() });
const jobName = () => `test-${randomUUID()}`;
const rowOf = async (job: string) =>
  (await db.select().from(schema.jobRuns).where(eq(schema.jobRuns.job, job)))[0];
const fail = (e: unknown) => async () => {
  throw e;
};

describe("runJob", () => {
  it("records an ok run with its summary and exits 0", async () => {
    const job = jobName();
    const alert = vi.fn(async () => {});
    expect(await runJob(db, job, async () => ({ sent: 2 }), alert, quiet() as never)).toBe(0);
    const row = await rowOf(job);
    expect(row).toMatchObject({ status: "ok", summary: { sent: 2 }, error: null });
    expect(row?.finishedAt).toBeInstanceOf(Date);
    expect(alert).not.toHaveBeenCalled();
  });

  it("records a failed run, alerts once and exits 1", async () => {
    const job = jobName();
    const alert = vi.fn(async () => {});
    const code = await runJob(db, job, fail(new JobFailure("boom")), alert, quiet() as never);
    expect(code).toBe(1);
    expect(await rowOf(job)).toMatchObject({ status: "failed", error: "boom" });
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenCalledWith(
      `[${process.env.APP_SLUG ?? "app"}] job ${job} failed: boom`,
    );
  });

  it("still exits 1 when the alert itself throws, and logs it", async () => {
    const job = jobName();
    const log = quiet();
    const code = await runJob(
      db,
      job,
      fail(new JobFailure("boom")),
      fail(new Error("telegram down")),
      log as never,
    );
    expect(code).toBe(1);
    expect(await rowOf(job)).toMatchObject({ status: "failed" });
    expect(log.error).toHaveBeenCalled();
  });

  it("uses the domain code for an AppError", async () => {
    const job = jobName();
    await runJob(
      db,
      job,
      fail(new InvalidStateError("telegram_chat_missing")),
      async () => {},
      quiet() as never,
    );
    expect((await rowOf(job))?.error).toBe("telegram_chat_missing");
  });

  it("never puts the text of an unknown error (SQL, params) into the row or the alert", async () => {
    const job = jobName();
    const alert = vi.fn(async () => {});
    const leak = "select secret from t where k = 'sk" + "-live-123'";
    await runJob(db, job, fail(new Error(leak)), alert, quiet() as never);
    const row = await rowOf(job);
    expect(row?.error).not.toContain("sk-live");
    expect(row?.error).toContain("Error");
    expect(JSON.stringify(alert.mock.calls)).not.toContain("sk-live");
  });

  it("appends the cleanup failure of an error to the row and the alert", async () => {
    const job = jobName();
    const alert = vi.fn(async () => {});
    const err = Object.assign(new JobFailure("send failed"), {
      cleanupError: new JobFailure("log delete failed"),
    });
    await runJob(db, job, fail(err), alert, quiet() as never);
    const text = "send failed; cleanup failed: log delete failed";
    expect((await rowOf(job))?.error).toBe(text);
    expect(alert).toHaveBeenCalledWith(
      `[${process.env.APP_SLUG ?? "app"}] job ${job} failed: ${text}`,
    );
  });

  it("logs the full error with its cause chain but never the query params", async () => {
    const job = jobName();
    const log = quiet();
    const cipher = "cipher" + "text-abc123";
    const driver = Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:1"), {
      code: "ECONNREFUSED",
    });
    const err = new Error(
      `Failed query: insert into t values ($1)
params: ${cipher}`,
      {
        cause: driver,
      },
    );
    const alert = vi.fn(async () => {});
    await runJob(db, job, fail(err), alert, log as never);
    expect(log.error).toHaveBeenCalledTimes(1);
    const entry = JSON.stringify(log.error.mock.calls[0]);
    expect(entry).toContain("Failed query: insert into t values");
    expect(entry).toContain("ECONNREFUSED");
    expect(entry).toContain("at ");
    expect(entry).not.toContain(cipher);
    expect(JSON.stringify(alert.mock.calls)).not.toContain(cipher);
    expect((await rowOf(job))?.error).not.toContain(cipher);
  });
});

describe("describeError", () => {
  it("shows a network errno from the cause chain", () => {
    const err = new Error("wrapped", {
      cause: Object.assign(new Error("x"), { code: "ECONNREFUSED" }),
    });
    expect(describeError(err)).toBe("Error (ECONNREFUSED)");
  });
  it("still shows a postgres code", () => {
    expect(describeError(Object.assign(new Error("x"), { code: "23505" }))).toBe(
      "Error (pg 23505)",
    );
  });
});

describe("safeErr", () => {
  it("recurses at most two levels and projects only known fields", () => {
    const deep = new Error("l3");
    const l2 = new Error("l2", { cause: deep });
    const l1 = new Error("l1", { cause: l2 });
    const top = Object.assign(new Error("l0", { cause: l1 }), { params: ["secret"] });
    const out = safeErr(top) as { cause: { cause: { cause?: unknown } } };
    expect(out.cause.cause.cause).toBeUndefined();
    expect(JSON.stringify(out)).not.toContain("secret");
  });
});

describe("ops alert throttle", () => {
  const rows = (job: string) => db.select().from(schema.jobRuns).where(eq(schema.jobRuns.job, job));
  const failWith = (job: string, text: string, alert: () => Promise<void>, log = quiet()) =>
    runJob(db, job, fail(new JobFailure(text)), alert, log as never);

  it("sends one alert for consecutive identical failures; every run stays failed", async () => {
    const job = jobName();
    const alert = vi.fn(async () => {});
    const log = quiet();
    expect(await failWith(job, "same", alert, log)).toBe(1);
    expect(await failWith(job, "same", alert, log)).toBe(1);
    expect(alert).toHaveBeenCalledTimes(1);
    expect(log.info).toHaveBeenCalledWith({ job }, "ops alert throttled");
    const all = await rows(job);
    expect(all.map((r) => r.status)).toEqual(["failed", "failed"]);
    expect(all.map((r) => (r.summary as { alerted: boolean }).alerted).sort()).toEqual([
      false,
      true,
    ]);
  });

  it("a different error text alerts", async () => {
    const job = jobName();
    const alert = vi.fn(async () => {});
    await failWith(job, "first", alert);
    await failWith(job, "second", alert);
    expect(alert).toHaveBeenCalledTimes(2);
  });

  it("alerts again once the previous alerted failure is older than the window", async () => {
    const job = jobName();
    const alert = vi.fn(async () => {});
    await failWith(job, "same", alert);
    await db
      .update(schema.jobRuns)
      .set({ finishedAt: sql`now() - interval '7 hours'` })
      .where(eq(schema.jobRuns.job, job));
    await failWith(job, "same", alert);
    expect(alert).toHaveBeenCalledTimes(2);
  });

  it("alerts again when the previous alert could not be sent", async () => {
    const job = jobName();
    const down = vi.fn(fail(new Error("telegram down")));
    const alert = vi.fn(async () => {});
    await failWith(job, "same", down);
    await failWith(job, "same", alert);
    expect(down).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenCalledTimes(1);
    const flags = (await rows(job)).map((r) => (r.summary as { alerted: boolean }).alerted);
    expect(flags.sort()).toEqual([false, true]);
  });
});

describe("failed run summary", () => {
  it("records the summary the error carries next to the sanitized error", async () => {
    const job = jobName();
    const log = quiet();
    const err = withJobSummary(new Error("x"), { a: 1 });
    expect(await runJob(db, job, fail(err), async () => {}, log as never)).toBe(1);
    expect(await rowOf(job)).toMatchObject({
      status: "failed",
      summary: { a: 1, alerted: true },
    });
    expect(JSON.stringify(log.error.mock.calls[0])).toContain('"a":1');
  });

  it("records the final-failed count of a mail run", async () => {
    const job = jobName();
    const err = withFinalFailed(new JobFailure("mail partly failed"), 2);
    await runJob(db, job, fail(err), async () => {}, quiet() as never);
    expect(await rowOf(job)).toMatchObject({ status: "failed", summary: { finalFailed: 2 } });
  });

  it("a mail run with permanent failures is a failed run whose alert names the rows", async () => {
    const job = jobName();
    const alert = vi.fn(async (_text: string) => {});
    const err = withJobSummary(
      withFinalFailed(new MailFinalFailedError(["id-1", "id-2"]), 2),
      { sent: 1, failed: 2, retried: 0, checked: 0 },
    );
    expect(await runJob(db, job, fail(err), alert, quiet() as never)).toBe(1);
    expect(await rowOf(job)).toMatchObject({
      status: "failed",
      error: expect.stringContaining("id-1"),
      summary: { sent: 1, failed: 2, finalFailed: 2 },
    });
    expect(alert.mock.calls[0]?.[0]).toContain("id-2");
  });

  it("a plain error keeps the bare alerted flag", async () => {
    const job = jobName();
    await runJob(db, job, fail(new JobFailure("boom")), async () => {}, quiet() as never);
    expect((await rowOf(job))?.summary).toEqual({ alerted: true });
  });
});

describe("unconfigured ops alert", () => {
  it("leaves the row alerted:false so a later configured alert is not throttled", async () => {
    const job = jobName();
    const log = quiet();
    const unconfigured = alertFromEnv({});
    expect(await runJob(db, job, fail(new JobFailure("same")), unconfigured, log as never)).toBe(1);
    expect((await rowOf(job))?.summary).toEqual({ alerted: false });
    expect(log.error).toHaveBeenCalledWith(expect.objectContaining({ job }), "ops alert failed");
    const alert = vi.fn(async () => {});
    await runJob(db, job, fail(new JobFailure("same")), alert, log as never);
    expect(alert).toHaveBeenCalledTimes(1);
  });
});
