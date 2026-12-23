const SUMMARY_KEY = "__jobSummary";

/**
 * Attaches the partial summary of a run to the error that ends it, so the job runner can still
 * record per-tenant outcomes of a failed run. Returns the same error.
 */
export function withJobSummary<E>(err: E, summary: Record<string, unknown>): E {
  if (typeof err === "object" && err !== null) Object.assign(err, { [SUMMARY_KEY]: summary });
  return err;
}

/** The summary withJobSummary put on an error, undefined when there is none. */
export function jobSummaryOf(err: unknown): Record<string, unknown> | undefined {
  if (typeof err !== "object" || err === null) return undefined;
  const s = (err as Record<string, unknown>)[SUMMARY_KEY];
  return typeof s === "object" && s !== null ? (s as Record<string, unknown>) : undefined;
}
