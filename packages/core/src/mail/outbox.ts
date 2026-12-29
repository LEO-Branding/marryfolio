import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, lte, or, schema, sql, type Db } from "@app/db";
import { DRY_RUN_PROVIDER_PREFIX, MailError, type DeliveryState, type Mailer } from "@app/mail";
import type { Logger } from "@app/shared/logger";
import { withJobSummary } from "../jobs/job-error.js";
import { errorText } from "../safe-err.js";
import { assertCan, type DbOrTx, type TenantContext } from "../tenancy/context.js";
import { textToHtml } from "./sender.js";

export type MailInput = {
  tenantId: string | null;
  kind: string;
  dedupeKey?: string;
  to: string;
  cc?: string[];
  from: string;
  replyTo: string;
  subject: string;
  bodyText: string;
  bodyHtml?: string;
};

export type MailDeps = { db: Db; mailer: Mailer; log: Logger; now: () => Date };

export type EmailStatus = (typeof schema.EMAIL_STATUSES)[number];

const HOUR_MS = 3_600_000;
// A claim this old belongs to a run that died; the row is retried under the same key.
const STALE_CLAIM_MS = HOUR_MS;
// Resend forgets an idempotency key after 24 h, after which a retry could deliver a second copy.
const KEY_TRUST_MS = 23 * HOUR_MS;
// Complaints arrive days later, so delivered rows stay polled for this long.
const POLL_WINDOW_MS = 72 * HOUR_MS;
const POLL_BATCH = 100;
const MAX_LAST_ERROR = 500;
const MAX_SEND_ATTEMPTS = 5;
const BACKOFF_HOURS = [1, 2, 4, 8];
export const UNKNOWN_OUTCOME = "unknown outcome";
const AMBIGUOUS_SUFFIX = " (an earlier attempt may have been accepted)";

const log = schema.emailOutbox;
const BLANKED_BODY = { bodyText: "", bodyHtml: null } as const;
type OutboxRow = typeof log.$inferSelect;

function backoffAt(failedAttempts: number, now: Date): Date | null {
  const h = BACKOFF_HOURS[failedAttempts - 1];
  if (failedAttempts >= MAX_SEND_ATTEMPTS || h === undefined) return null;
  return new Date(now.getTime() + h * HOUR_MS);
}

/** `null` means the dedupe key was already used. A mail without a key never collides. */
export async function enqueueMail(tx: DbOrTx, m: MailInput): Promise<{ id: string } | null> {
  const [row] = await tx
    .insert(log)
    .values({
      tenantId: m.tenantId,
      kind: m.kind,
      // The column is NOT NULL so platform mail (null tenant) dedupes; a keyless mail gets a fresh key.
      dedupeKey: m.dedupeKey ?? randomUUID(),
      toAddress: m.to,
      cc: m.cc ?? [],
      fromHeader: m.from,
      replyTo: m.replyTo,
      subject: m.subject,
      bodyText: m.bodyText,
      bodyHtml: m.bodyHtml ?? null,
      status: "queued",
      nextAttemptAt: sql`now()`,
    })
    .onConflictDoNothing()
    .returning({ id: log.id });
  return row ?? null;
}

// Repeated in the locked re-read: the unlocked list may be stale by the time a row is claimed.
function dueCondition(now: Date) {
  return or(
    eq(log.status, "queued"),
    and(eq(log.status, "failed"), lte(log.nextAttemptAt, now)),
    and(eq(log.status, "sending"), lte(log.claimedAt, new Date(now.getTime() - STALE_CLAIM_MS))),
  );
}

/**
 * Whether Resend may have accepted the message although the call failed. Only a 429 proves it did
 * not; network errors, timeouts, 5xx and malformed 2xx bodies may all hide an accepted email. A 429
 * after such an attempt does not clear the doubt, hence the suffix.
 */
function isAmbiguous(lastError: string | null): boolean {
  if (!lastError?.startsWith("transient:")) return false;
  return !lastError.startsWith("transient:429:") || lastError.endsWith(AMBIGUOUS_SUFFIX);
}

/** For the owner's log: a final row whose email may still have reached the recipient, so a resend may duplicate it. */
export function mayHaveBeenAccepted(lastError: string | null): boolean {
  if (lastError === UNKNOWN_OUTCOME) return true;
  return isAmbiguous(lastError) || (lastError?.endsWith(AMBIGUOUS_SUFFIX) ?? false);
}

function failureText(err: unknown, priorAmbiguous: boolean): string {
  // MailError messages are fixed strings without the key; anything else goes through errorText,
  // which never copies a message.
  const text =
    err instanceof MailError
      ? `${err.kind}:${err.status ?? (err.kind === "transient" ? "network" : "none")}:${err.message}`
      : `transient:unknown:${errorText(err, "send failed: ")}`;
  // A permanent answer (e.g. 409 for the reused key) after a doubtful attempt keeps the doubt too.
  if (priorAmbiguous && !isAmbiguous(text)) {
    return text.slice(0, MAX_LAST_ERROR - AMBIGUOUS_SUFFIX.length) + AMBIGUOUS_SUFFIX;
  }
  return text.slice(0, MAX_LAST_ERROR);
}

type PriorState = Pick<OutboxRow, "status" | "claimedAt" | "firstAttemptAt">;
type Claim =
  | { kind: "skip" }
  | { kind: "unknown_outcome" }
  | { kind: "send"; row: OutboxRow; claimedAt: Date; prior: PriorState; priorAmbiguous: boolean };

async function claimRow(db: Db, id: string, now: Date): Promise<Claim> {
  return db.transaction(async (tx): Promise<Claim> => {
    // SKIP LOCKED: a concurrent run holding the row makes this one move on instead of waiting.
    const [row] = await tx
      .select()
      .from(log)
      .where(and(eq(log.id, id), dueCondition(now)))
      .for("update", { skipLocked: true });
    if (!row) return { kind: "skip" };
    const thisRow = eq(log.id, id);

    // A `sending` row may have reached Resend before its run died.
    const priorAmbiguous = row.status === "sending" || isAmbiguous(row.lastError);
    if (
      priorAmbiguous &&
      row.firstAttemptAt !== null &&
      now.getTime() - row.firstAttemptAt.getTime() >= KEY_TRUST_MS
    ) {
      await tx
        .update(log)
        .set({ status: "failed", nextAttemptAt: null, lastError: UNKNOWN_OUTCOME })
        .where(thisRow);
      return { kind: "unknown_outcome" };
    }

    await tx
      .update(log)
      .set({ status: "sending", claimedAt: now, firstAttemptAt: row.firstAttemptAt ?? now })
      .where(thisRow);
    return {
      kind: "send",
      row,
      claimedAt: now,
      prior: { status: row.status, claimedAt: row.claimedAt, firstAttemptAt: row.firstAttemptAt },
      priorAmbiguous,
    };
  });
}

type SendOutcome = { ok: true; providerId: string } | { ok: false; err: unknown };

async function recordResult(
  db: Db,
  claim: Extract<Claim, { kind: "send" }>,
  outcome: SendOutcome,
  now: Date,
  immediate: boolean,
): Promise<"sent" | "retry" | "final_failed" | "lost"> {
  const { row } = claim;
  // Only our own claim: a run that outlived STALE_CLAIM_MS has lost the row to a newer claim.
  const ours = and(
    eq(log.id, row.id),
    eq(log.status, "sending"),
    eq(log.claimedAt, claim.claimedAt),
  );

  if (!outcome.ok && outcome.err instanceof MailError && outcome.err.kind === "auth") {
    // A configuration fault, not this message's: undo the claim so no attempt is burnt.
    await db.update(log).set(claim.prior).where(ours);
    throw outcome.err;
  }

  if (outcome.ok) {
    const [updated] = await db
      .update(log)
      .set({
        status: "sent",
        // Invite and reset bodies carry one-time token URLs; nothing below needs them once sent.
        ...BLANKED_BODY,
        providerMessageId: outcome.providerId,
        sentAt: now,
        nextAttemptAt: null,
        lastError: null,
      })
      .where(ours)
      .returning({ id: log.id });
    return updated ? "sent" : "lost";
  }

  const err = outcome.err;
  const attempts = row.attempts + 1;
  const transient = !(err instanceof MailError) || err.kind === "transient";
  const backoff = transient ? backoffAt(attempts, now) : null;
  // A row dispatched in-request stays due for the next mail run (a reset token lives 1 h); the
  // provider dedupes on row.id for 24 h and KEY_TRUST_MS guards the tail. Final failures stay final.
  const next = immediate && backoff !== null ? now : backoff;
  const [updated] = await db
    .update(log)
    .set({
      status: "failed",
      attempts,
      nextAttemptAt: next,
      lastError: failureText(err, claim.priorAmbiguous),
    })
    .where(ours)
    .returning({ id: log.id });
  if (!updated) return "lost";
  return next === null ? "final_failed" : "retry";
}

type RowResult = "sent" | "retry" | "final_failed" | "lost" | "skip";

async function processRow(deps: MailDeps, id: string, immediate = false): Promise<RowResult> {
  const now = deps.now();
  const claim = await claimRow(deps.db, id, now);
  if (claim.kind === "skip") return "skip";
  if (claim.kind === "unknown_outcome") return "final_failed";

  const { row } = claim;
  let outcome: SendOutcome;
  try {
    const { providerId } = await deps.mailer.send({
      from: row.fromHeader,
      replyTo: row.replyTo,
      to: row.toAddress,
      ...(row.cc.length > 0 ? { cc: row.cc } : {}),
      subject: row.subject,
      text: row.bodyText,
      html: row.bodyHtml ?? textToHtml(row.bodyText),
      idempotencyKey: row.id,
    });
    outcome = { ok: true, providerId };
  } catch (err) {
    outcome = { ok: false, err };
  }
  const recorded = await recordResult(deps.db, claim, outcome, now, immediate);
  if (recorded === "lost") {
    // Not an error (the newer claim records its own result), but a run this slow needs a look.
    deps.log.warn({ emailOutboxId: id }, "email result dropped: the row was claimed again");
  }
  return recorded;
}

/** Sends one row now. "queued" covers a scheduled retry and a row another run already holds. */
export async function dispatchNow(deps: MailDeps, id: string): Promise<"sent" | "queued" | "failed"> {
  const r = await processRow(deps, id, true);
  if (r === "sent") return "sent";
  if (r !== "final_failed") return "queued";
  // Nothing retries or counts this row again, so this line is the only trace. The id, never the address.
  deps.log.error({ emailOutboxId: id }, "email not sent and will not be retried");
  return "failed";
}

export async function deliverDueEmails(
  deps: MailDeps,
  opts: { ids?: string[] } = {},
): Promise<{ sent: number; failed: number; retried: number; failedIds: string[] }> {
  const result = { sent: 0, failed: 0, retried: 0, failedIds: [] as string[] };
  if (opts.ids?.length === 0) return result;
  const due = await deps.db
    .select({ id: log.id })
    .from(log)
    .where(and(dueCondition(deps.now()), opts.ids === undefined ? undefined : inArray(log.id, opts.ids)))
    .orderBy(asc(log.createdAt), asc(log.id));

  // Sequential on purpose: the mailer spaces its calls, and one claim at a time keeps a crash to one row.
  for (const { id } of due) {
    let r: RowResult;
    try {
      r = await processRow(deps, id);
    } catch (err) {
      throw withFinalFailed(err, result.failed);
    }
    if (r === "sent") result.sent++;
    else if (r === "retry") result.retried++;
    else if (r === "final_failed") {
      result.failed++;
      result.failedIds.push(id);
    }
  }
  return result;
}

async function applyDelivery(db: Db, id: string, state: DeliveryState, now: Date): Promise<void> {
  await db.transaction(async (tx) => {
    const thisRow = eq(log.id, id);
    const [row] = await tx.select().from(log).where(thisRow).for("update");
    if (!row || (row.status !== "sent" && row.status !== "delivered")) return;
    const next = state === "pending" ? row.status : state;
    await tx
      .update(log)
      .set({
        deliveryCheckedAt: now,
        status: next,
        ...(next === "delivered" ? BLANKED_BODY : {}),
        ...(next === "failed" ? { nextAttemptAt: null, lastError: "delivery failed" } : {}),
      })
      .where(thisRow);
  });
}

export async function pollDeliveries(
  deps: MailDeps,
  opts: { ids?: string[] } = {},
): Promise<{ checked: number }> {
  if (opts.ids?.length === 0) return { checked: 0 };
  const now = deps.now();
  // Each mailer only knows its own ids: the dry-run one would call every real email delivered,
  // and Resend answers 404 for a dry-run id.
  const dryRunId = sql`starts_with(${log.providerMessageId}, ${DRY_RUN_PROVIDER_PREFIX})`;
  const batch = await deps.db
    .select({ id: log.id, providerMessageId: log.providerMessageId })
    .from(log)
    .where(
      and(
        inArray(log.status, ["sent", "delivered"]),
        gte(log.sentAt, new Date(now.getTime() - POLL_WINDOW_MS)),
        deps.mailer.mode === "dry-run" ? dryRunId : sql`not ${dryRunId}`,
        opts.ids === undefined ? undefined : inArray(log.id, opts.ids),
      ),
    )
    // Least recently checked first, so a backlog over POLL_BATCH rotates instead of starving.
    .orderBy(sql`${log.deliveryCheckedAt} asc nulls first`, asc(log.id))
    .limit(POLL_BATCH);

  let checked = 0;
  let pollErrors = 0;
  let lastError: unknown = null;
  for (const r of batch) {
    if (!r.providerMessageId) throw new Error("sent email_outbox row without provider_message_id");
    let state: DeliveryState;
    try {
      state = await deps.mailer.getDelivery(r.providerMessageId);
    } catch (err) {
      // A bad key fails every row alike; surface it rather than poll nothing every run.
      if (err instanceof MailError && err.kind === "auth") throw err;
      pollErrors++;
      lastError = err;
      deps.log.error(
        {
          emailOutboxId: r.id,
          kind: err instanceof MailError ? err.kind : "unexpected",
          status: err instanceof MailError ? err.status : null,
        },
        "delivery poll failed",
      );
      // A permanent error repeats every run; stamping the check moves the row behind the others
      // instead of letting it hold a NULLS FIRST slot forever. The status is still not guessed.
      if (err instanceof MailError && err.kind === "permanent") {
        await deps.db
          .update(log)
          .set({ deliveryCheckedAt: now })
          .where(and(eq(log.id, r.id), inArray(log.status, ["sent", "delivered"])));
      }
      // No answer is not an answer: the status stays as is and is asked again next run.
      continue;
    }
    await applyDelivery(deps.db, r.id, state, now);
    checked++;
  }
  // Bounces and complaints go unrecorded while every poll fails, so the run must go red.
  if (batch.length > 0 && pollErrors === batch.length) throw lastError;
  return { checked };
}

const FINAL_FAILED_KEY = "mailFinalFailed";

/**
 * Carries the rows this run already made final failed on the error that ends the run,
 * so the job can still name them in its alert. Returns the same error.
 */
export function withFinalFailed(err: unknown, finalFailed: number): unknown {
  if (finalFailed > 0 && typeof err === "object" && err !== null) {
    Object.assign(err, { [FINAL_FAILED_KEY]: finalFailed });
  }
  return err;
}

/** The count withFinalFailed put on an error, 0 when there is none. */
export function finalFailedOf(err: unknown): number {
  if (typeof err !== "object" || err === null) return 0;
  const n = (err as Record<string, unknown>)[FINAL_FAILED_KEY];
  return typeof n === "number" ? n : 0;
}

const MAX_NAMED_IDS = 10;

/**
 * Ends a mail run that made rows permanently failed, so job_runs and the ops alert do not stay green.
 * The message is stored and sent to Telegram: outbox row ids only, never recipients.
 */
export class MailFinalFailedError extends Error {
  constructor(readonly ids: readonly string[]) {
    const shown = ids.slice(0, MAX_NAMED_IDS).join(", ");
    const more = ids.length > MAX_NAMED_IDS ? ` and ${ids.length - MAX_NAMED_IDS} more` : "";
    super(`mail: ${ids.length} email(s) failed permanently (${shown}${more})`);
    this.name = "MailFinalFailedError";
  }
}

type MailRunResult = Awaited<ReturnType<typeof runMail>>;

/** A run with permanently failed rows is a failed run that keeps its counts; otherwise the summary. */
export function mailJobOutcome(res: MailRunResult): MailRunResult {
  if (res.failed === 0) return res;
  // The stored summary is capped like the message; `failed` carries the full count.
  const summary = { ...res, failedIds: res.failedIds.slice(0, MAX_NAMED_IDS) };
  throw withJobSummary(withFinalFailed(new MailFinalFailedError(res.failedIds), res.failed), summary);
}

/** The `mail` job body. */
export async function runMailJob(deps: MailDeps) {
  return mailJobOutcome(await runMail(deps));
}

/** Deliver then poll; a failure in one step never hides the other's outcome. */
export async function runMail(
  deps: MailDeps,
  // Injectable so the error-combining paths are testable without a failing provider.
  steps: {
    deliver: (d: MailDeps) => ReturnType<typeof deliverDueEmails>;
    poll: (d: MailDeps) => ReturnType<typeof pollDeliveries>;
  } = { deliver: deliverDueEmails, poll: pollDeliveries },
): Promise<{
  sent: number;
  failed: number;
  retried: number;
  failedIds: string[];
  checked: number;
}> {
  let delivered: Awaited<ReturnType<typeof deliverDueEmails>> | null = null;
  let deliverError: unknown = null;
  try {
    delivered = await steps.deliver(deps);
  } catch (err) {
    deliverError = err;
  }
  let polled: { checked: number };
  try {
    polled = await steps.poll(deps);
  } catch (pollError) {
    // A failed poll must not hide the final failures the deliver step already committed.
    const finalFailed = delivered?.failed ?? finalFailedOf(deliverError);
    if (deliverError === null) throw withFinalFailed(pollError, finalFailed);
    throw withFinalFailed(
      new AggregateError([deliverError, pollError], "mail delivery and poll both failed", {
        cause: pollError,
      }),
      finalFailed,
    );
  }
  if (deliverError !== null || delivered === null) throw deliverError;
  return { ...delivered, ...polled };
}

const OUTBOX_LIMIT_MAX = 200;

export async function listOutbox(ctx: TenantContext, opts: { status?: EmailStatus; limit: number }) {
  assertCan(ctx, "settings.manage");
  return ctx.db
    .select({
      id: log.id,
      kind: log.kind,
      status: log.status,
      toAddress: log.toAddress,
      subject: log.subject,
      attempts: log.attempts,
      nextAttemptAt: log.nextAttemptAt,
      lastError: log.lastError,
      providerMessageId: log.providerMessageId,
      createdAt: log.createdAt,
      sentAt: log.sentAt,
    })
    .from(log)
    .where(
      and(
        eq(log.tenantId, ctx.tenantId),
        opts.status === undefined ? undefined : eq(log.status, opts.status),
      ),
    )
    .orderBy(desc(log.createdAt), desc(log.id))
    .limit(Math.max(1, Math.min(opts.limit, OUTBOX_LIMIT_MAX)));
}
