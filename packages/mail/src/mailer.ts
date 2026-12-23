// Resend API facts (checked 2026-10-13):
// - POST /emails -> { id }; GET /emails/{id} -> email object with `last_event`:
//   https://resend.com/docs/api-reference/emails/retrieve-email
// - Event names (email.<event>): https://resend.com/docs/webhooks/event-types
// - Default limit 10 req/s per team, 401 missing key, 403 invalid key, 429 rate limited:
//   https://resend.com/docs/api-reference/introduction
import { z } from "zod";

export interface MailMessage {
  from: string;
  replyTo: string;
  to: string;
  cc?: string[];
  subject: string;
  text: string;
  html: string;
  idempotencyKey: string;
}
export type DeliveryState = "pending" | "delivered" | "bounced" | "complained" | "failed";
export interface Mailer {
  /** "dry-run" sends nothing; the app then keeps its pending sends for the live run. */
  readonly mode: "live" | "dry-run";
  send(msg: MailMessage): Promise<{ providerId: string }>;
  getDelivery(providerId: string): Promise<DeliveryState>;
}

export type MailErrorKind = "transient" | "permanent" | "auth";

// Messages are fixed strings built from the kind and status only: a fetch error or a response
// body can echo the Authorization header or the recipient, so neither may reach a message.
export class MailError extends Error {
  readonly kind: MailErrorKind;
  readonly status: number | null;
  /** Name/code of the underlying throw (e.g. `TypeError/ECONNREFUSED`), never its message. */
  readonly detail: string | null;
  constructor(
    kind: MailErrorKind,
    message: string,
    status: number | null = null,
    detail: string | null = null,
  ) {
    super(message);
    this.name = "MailError";
    this.kind = kind;
    this.status = status;
    this.detail = detail;
  }
}

const IDENT_RE = /^[A-Za-z0-9_]{1,40}$/;

/** Only identifier-shaped name and code survive: they say what failed without echoing request data. */
function throwDetail(err: unknown): string {
  const parts: string[] = [];
  const e = err as { name?: unknown; code?: unknown; cause?: { code?: unknown } } | null;
  if (typeof e?.name === "string" && IDENT_RE.test(e.name)) parts.push(e.name);
  const code = typeof e?.code === "string" ? e.code : e?.cause?.code;
  if (typeof code === "string" && IDENT_RE.test(code)) parts.push(code);
  return parts.length > 0 ? parts.join("/") : "unknown";
}

const sendResponseSchema = z.object({ id: z.string().min(1) });
const emailResponseSchema = z.object({ last_event: z.string().min(1) });

const EVENT_STATE: Record<string, DeliveryState> = {
  delivered: "delivered",
  opened: "delivered",
  clicked: "delivered",
  bounced: "bounced",
  suppressed: "bounced",
  complained: "complained",
  failed: "failed",
  canceled: "failed",
  sent: "pending",
  queued: "pending",
  scheduled: "pending",
  delivery_delayed: "pending",
  // Inbound-only event; an outbound email never reaches it, but it is documented.
  received: "pending",
};

function classify(status: number): MailErrorKind {
  if (status === 401 || status === 403) return "auth";
  if (status === 429 || status >= 500) return "transient";
  if (status >= 400) return "permanent";
  // Unexpected 1xx/3xx (redirects are not followed): retrying is the safe reading.
  return "transient";
}

export interface ResendMailerOptions {
  apiKey: string;
  fetch?: typeof fetch;
  baseUrl?: string;
  timeoutMs?: number;
  minIntervalMs?: number;
  onUnknownEvent?: (event: string) => void;
}

export function createResendMailer(opts: ResendMailerOptions): Mailer {
  // A stray newline from an env file makes every request throw a header error, which would retry
  // as transient for hours; refusing here turns it into one clear auth failure.
  if (opts.apiKey === "" || /[\s\p{Cc}]/u.test(opts.apiKey)) {
    throw new MailError(
      "auth",
      "RESEND_API_KEY is empty or contains whitespace or control characters",
      null,
      "invalid-key",
    );
  }
  const doFetch = opts.fetch ?? fetch;
  const base = (opts.baseUrl ?? "https://api.resend.com").replace(/\/+$/, "");
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const minIntervalMs = opts.minIntervalMs ?? 600;

  // Per-instance queue: each call starts only after the previous one settled and at least
  // minIntervalMs after the previous start, so a batch stays under Resend's 10 req/s.
  let tail: Promise<unknown> = Promise.resolve();
  let lastStart = 0;
  function spaced<T>(fn: () => Promise<T>): Promise<T> {
    const run = tail.then(async () => {
      const wait = lastStart + minIntervalMs - Date.now();
      if (wait > 0) await new Promise<void>((r) => setTimeout(r, wait));
      lastStart = Date.now();
      return fn();
    });
    tail = run.catch(() => undefined);
    return run;
  }

  async function call<S extends z.ZodType>(
    path: string,
    init: { method: string; headers?: Record<string, string>; body?: string },
    schema: S,
  ): Promise<z.infer<S>> {
    let status: number;
    let payload: unknown;
    try {
      const res = await doFetch(base + path, {
        method: init.method,
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          Authorization: `Bearer ${opts.apiKey}`,
          "User-Agent": "app-mail",
          Accept: "application/json",
          ...init.headers,
        },
        ...(init.body !== undefined ? { body: init.body } : {}),
      });
      status = res.status;
      if (res.ok) {
        payload = await res.json();
      } else {
        // Never read an error body (it may echo secrets); cancel it so the socket is released.
        try {
          await res.body?.cancel();
        } catch {
          // Releasing the socket is best effort.
        }
      }
    } catch (err) {
      const detail = throwDetail(err);
      throw new MailError("transient", `Resend request failed: network (${detail})`, null, detail);
    }
    if (status < 200 || status >= 300) {
      throw new MailError(classify(status), `Resend responded with HTTP ${status}`, status);
    }
    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      throw new MailError("transient", "Resend response did not match the expected shape", status);
    }
    return parsed.data;
  }

  return {
    mode: "live",
    send: (msg) =>
      spaced(async () => {
        const out = await call(
          "/emails",
          {
            method: "POST",
            headers: { "Content-Type": "application/json", "Idempotency-Key": msg.idempotencyKey },
            body: JSON.stringify({
              from: msg.from,
              to: [msg.to],
              ...(msg.cc && msg.cc.length > 0 ? { cc: msg.cc } : {}),
              reply_to: msg.replyTo,
              subject: msg.subject,
              text: msg.text,
              html: msg.html,
            }),
          },
          sendResponseSchema,
        );
        return { providerId: out.id };
      }),
    getDelivery: (providerId) =>
      spaced(async () => {
        const out = await call(
          `/emails/${encodeURIComponent(providerId)}`,
          { method: "GET" },
          emailResponseSchema,
        );
        const state = EVENT_STATE[out.last_event];
        if (state) return state;
        try {
          opts.onUnknownEvent?.(out.last_event);
        } catch {
          // A faulty observer must not change the delivery result.
        }
        return "pending";
      }),
  };
}

/** Lets the app log tell a rehearsal apart from a real send without keeping a second flag per row. */
export const DRY_RUN_PROVIDER_PREFIX = "dryrun_";

export function createDryRunMailer(opts: { log?: (line: string) => void } = {}): Mailer {
  const log = opts.log ?? ((line: string) => console.log(line));
  let n = 0;
  return {
    mode: "dry-run",
    async send(msg) {
      n += 1;
      // Body is left out on purpose: it can carry client data and links.
      // JSON.stringify keeps a newline in either field from forging a second log line.
      log(`[mail:dry-run] to=${JSON.stringify(msg.to)} subject=${JSON.stringify(msg.subject)}`);
      return { providerId: `${DRY_RUN_PROVIDER_PREFIX}${Date.now().toString(36)}_${n}` };
    },
    async getDelivery() {
      return "delivered";
    },
  };
}
