import { and, eq, inArray, schema, sql, type Db } from "@app/db";

export async function startJobRun(db: Db, job: string): Promise<string> {
  const [row] = await db
    .insert(schema.jobRuns)
    .values({ job })
    .returning({ id: schema.jobRuns.id });
  if (!row) throw new Error("job run insert returned no row");
  return row.id;
}

export async function finishJobRun(
  db: Db,
  id: string,
  result: { status: "ok" | "failed"; summary?: unknown; error?: string },
): Promise<void> {
  const rows = await db
    .update(schema.jobRuns)
    .set({
      status: result.status,
      finishedAt: sql`now()`,
      summary: result.summary ?? null,
      error: result.error ?? null,
    })
    // Only a running row can finish: a double finish would overwrite the recorded outcome.
    .where(and(eq(schema.jobRuns.id, id), eq(schema.jobRuns.status, "running")))
    .returning({ id: schema.jobRuns.id });
  if (rows.length === 0) throw new Error("job run not found or already finished");
}

export async function lastRuns(
  db: Db,
  jobs: readonly string[],
): Promise<
  Array<{ job: string; lastOkAt: Date | null; lastStatus: string | null; lastError: string | null }>
> {
  if (jobs.length === 0) return [];
  const list = [...jobs];
  const oks = await db
    .select({ job: schema.jobRuns.job, at: sql<Date | null>`max(${schema.jobRuns.finishedAt})` })
    .from(schema.jobRuns)
    .where(and(inArray(schema.jobRuns.job, list), eq(schema.jobRuns.status, "ok")))
    .groupBy(schema.jobRuns.job);
  const latest = await db
    .selectDistinctOn([schema.jobRuns.job], {
      job: schema.jobRuns.job,
      status: schema.jobRuns.status,
      error: schema.jobRuns.error,
    })
    .from(schema.jobRuns)
    .where(inArray(schema.jobRuns.job, list))
    .orderBy(schema.jobRuns.job, sql`${schema.jobRuns.startedAt} desc`, sql`${schema.jobRuns.id}`);
  const okAt = new Map(oks.map((r) => [r.job, r.at ? new Date(r.at) : null]));
  const last = new Map(latest.map((r) => [r.job, r]));
  return list.map((job) => ({
    job,
    lastOkAt: okAt.get(job) ?? null,
    lastStatus: last.get(job)?.status ?? null,
    lastError: last.get(job)?.error ?? null,
  }));
}

/** Start of the job's most recent successful run, or null when it never succeeded. */
export async function lastOkRunStart(db: Db, job: string): Promise<Date | null> {
  const [row] = await db
    .select({ at: sql<Date | string | null>`max(${schema.jobRuns.startedAt})` })
    .from(schema.jobRuns)
    .where(and(eq(schema.jobRuns.job, job), eq(schema.jobRuns.status, "ok")));
  return row?.at ? new Date(row.at) : null;
}

/**
 * True when a failed run of this job with the same error text already alerted within the window
 * and no successful run finished after it.
 */
export async function hasRecentAlertedFailure(
  db: Db,
  job: string,
  error: string,
  withinHours: number,
): Promise<boolean> {
  const rows = await db
    .select({ id: schema.jobRuns.id })
    .from(schema.jobRuns)
    .where(
      and(
        eq(schema.jobRuns.job, job),
        eq(schema.jobRuns.status, "failed"),
        sql`${schema.jobRuns.finishedAt} >= now() - make_interval(hours => ${withinHours})`,
        eq(schema.jobRuns.error, error),
        sql`${schema.jobRuns.summary}->>'alerted' = 'true'`,
        // A success after the alerted failure ends that outage: the same error again is news.
        sql`not exists (
          select 1 from ${schema.jobRuns} ok
          where ok.job = ${schema.jobRuns.job}
            and ok.status = 'ok'
            and ok.finished_at > ${schema.jobRuns.finishedAt}
        )`,
      ),
    )
    .orderBy(sql`${schema.jobRuns.finishedAt} desc nulls last`)
    .limit(1);
  return rows.length > 0;
}

/** Merges `alerted: true` into the run's summary, keeping whatever the run already recorded. */
export async function markJobRunAlerted(db: Db, id: string): Promise<void> {
  await db
    .update(schema.jobRuns)
    .set({
      summary: sql`coalesce(${schema.jobRuns.summary}, '{}'::jsonb) || '{"alerted": true}'::jsonb`,
    })
    .where(eq(schema.jobRuns.id, id));
}
