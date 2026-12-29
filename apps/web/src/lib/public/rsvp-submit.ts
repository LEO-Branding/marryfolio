import { NotFoundError, ValidationError } from "@app/core";
import type { Db } from "@app/db";
import { findGuestInvitation, submitRsvp } from "@app/module-wedding";
import { todayIn } from "@app/shared/dates";
import { LOCALES, pickLocale, type Locale } from "@app/shared/locale";
import { clientKey, demoMode } from "@/lib/demo-mode";
import { messagesFor } from "@/lib/i18n";
import { clientIp, createRateLimiter } from "@/lib/rate-limit";
import { publicSignup } from "@/lib/signup-config";
import { langParam, weddingLocale } from "./invitation-page";
import { parseRsvpForm } from "./parse-rsvp";

export type RsvpJson = { ok: boolean; code: string; message: string };
export type RsvpResult = { status: 303; location: string } | { status: 200 | 400 | 404 | 429; json: RsvpJson };

const WINDOW_MS = 10 * 60_000;
const perIp = createRateLimiter({ windowMs: WINDOW_MS, max: 30 });
const perToken = createRateLimiter({ windowMs: WINDOW_MS, max: 10 });

type ErrorKey = keyof ReturnType<typeof messagesFor>["public"]["errors"];

// Before the token is resolved there is no guest locale, so the message carries every language.
const everyLocale = (key: ErrorKey) => LOCALES.map((l) => messagesFor(l).public.errors[key]).join(" / ");

const failure = (status: 404 | 429, code: string, message: string): RsvpResult => ({
  status,
  json: { ok: false, code, message },
});

/**
 * `POST /g/<token>/rsvp`. The per-IP limit runs before the lookup (so unknown tokens are throttled too), the
 * per-token limit after it. A plain form POST gets a 303 back to the guest page with `?rsvp=ok|closed|invalid#rsvp`;
 * a JSON client (the template's invite.js) gets `{ ok, code, message }` with the message in the guest's locale.
 * `code` is `ok`, `closed`, `invalid` (unparseable form) or submitRsvp's validation code (`too_many`, `too_few`,
 * `not_invited`, ...). `readForm` is called only after the limits, the lookup and the deadline check, so a
 * throttled or unknown caller never makes the server read a body.
 */
export async function handleRsvpPost(
  db: Db,
  token: string,
  readForm: () => Promise<FormData>,
  opts: {
    wantsJson: boolean;
    ip: string;
    now: Date;
    mailDomain: string | null;
    baseUrl: string;
    /** The `?lang` the guest page was opened with (it is carried into the form action). */
    lang: string | null;
    /** Limits the admins' mail per workspace and day; on where strangers can create workspaces. */
    capMail?: boolean;
    /** The limit kept a mail back. For the log only: the guest is answered as usual. */
    onMailCapped?: (tenantId: string) => void;
  },
): Promise<RsvpResult> {
  if (!perIp.hit(opts.ip)) return failure(429, "rate_limited", everyLocale("rateLimited"));
  const inv = await findGuestInvitation(db, token);
  if (!inv) return failure(404, "not_found", everyLocale("notFound"));

  const lang = langParam(opts.lang);
  const locale: Locale = pickLocale([inv.guest.locale, lang], weddingLocale(inv.wedding));
  const t = messagesFor(locale).public;
  // Every visitor of a demo gets the same sample link, so one of them must not use up its limit for the others.
  const tokenKey = demoMode() ? `${inv.guest.token} ${opts.ip}` : inv.guest.token;
  if (!perToken.hit(tokenKey)) return failure(429, "rate_limited", t.errors.rateLimited);

  const outcome = (status: "ok" | "closed" | "invalid", code: string): RsvpResult =>
    opts.wantsJson
      ? {
          status: status === "ok" ? 200 : 400,
          json: { ok: status === "ok", code, message: status === "ok" ? t.rsvp.thanks : t.rsvp[status] },
        }
      : { status: 303, location: `/g/${inv.guest.token}?${lang ? `lang=${lang}&` : ""}rsvp=${status}#rsvp` };

  // Checked before parsing so a late guest is told "closed" whatever the form holds; submitRsvp re-checks it.
  const deadline = inv.wedding.rsvpDeadline;
  if (deadline !== null && todayIn(inv.timeZone, opts.now) > deadline) return outcome("closed", "closed");

  const parsed = parseRsvpForm(
    await readForm(),
    inv.events.filter((e) => e.rsvpEnabled).map((e) => e.id),
  );
  if (!parsed.ok) return outcome("invalid", "invalid");

  // On a demo every visitor reads the answers of the others, so a phone number or address is not kept.
  const { answers, message } = parsed.input;
  const input = demoMode() ? { answers, message } : parsed.input;
  try {
    const saved = await submitRsvp(db, inv.guest.token, input, {
      now: opts.now,
      mailDomain: opts.mailDomain,
      baseUrl: opts.baseUrl,
      capMail: opts.capMail ?? false,
    });
    if (saved.cappedTenantId) opts.onMailCapped?.(saved.cappedTenantId);
  } catch (err) {
    // Revoked or unpublished between the lookup and the write.
    if (err instanceof NotFoundError) return failure(404, "not_found", t.errors.notFound);
    if (err instanceof ValidationError) {
      if (err.issues.some((i) => i.path === "deadline")) return outcome("closed", "closed");
      return outcome("invalid", err.issues[0]?.message ?? "invalid");
    }
    throw err;
  }
  return outcome("ok", "ok");
}

// The form is a handful of short fields. A proxy hop may forward the body chunked (no Content-Length), so a missing
// header is read as a stream under the same cap; a malformed or oversized header is rejected without reading.
// The cap only holds because `/g/` is outside the proxy matcher (`src/proxy.ts`): a matched POST is buffered whole
// by Next before the route runs.
export const MAX_RSVP_BODY_BYTES = 64 * 1024;

/** Reads the body up to the cap; null once it is exceeded (the stream is cancelled, not drained). */
async function readCapped(body: ReadableStream<Uint8Array>): Promise<Uint8Array | null> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_RSVP_BODY_BYTES) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

/** The request's form, or an empty form (→ invalid) when the body is too large, malformed or unreadable. */
export async function readRsvpForm(req: Request): Promise<FormData> {
  const declared = req.headers.get("content-length");
  try {
    if (declared !== null) {
      if (!/^\d{1,9}$/.test(declared) || Number(declared) > MAX_RSVP_BODY_BYTES) return new FormData();
      return await req.formData();
    }
    if (req.body === null) return new FormData();
    const bytes = await readCapped(req.body);
    if (bytes === null) return new FormData();
    const headers = { "content-type": req.headers.get("content-type") ?? "" };
    return await new Response(bytes as BodyInit, { headers }).formData();
  } catch {
    return new FormData();
  }
}

/** `POST /g/<token>/rsvp` from the raw request: JSON vs plain from `Accept`, client IP, `?lang`, lazy body read. */
export async function rsvpRequest(
  db: Db,
  req: Request,
  token: string,
  opts: { now: Date; mailDomain: string | null; baseUrl: string; onMailCapped?: (tenantId: string) => void },
): Promise<Response> {
  const wantsJson = (req.headers.get("accept") ?? "").includes("application/json");
  const result = await handleRsvpPost(db, token, () => readRsvpForm(req), {
    wantsJson,
    ip: clientKey(clientIp(req.headers)),
    now: opts.now,
    mailDomain: opts.mailDomain,
    baseUrl: opts.baseUrl,
    lang: new URL(req.url).searchParams.get("lang"),
    capMail: publicSignup(),
    ...(opts.onMailCapped ? { onMailCapped: opts.onMailCapped } : {}),
  });
  return rsvpResponse(result, wantsJson);
}

/** HTTP response for a handler result: JSON clients get the body as JSON, a plain form POST gets the message as text. */
export function rsvpResponse(result: RsvpResult, wantsJson: boolean): Response {
  const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex" };
  if (result.status === 303) return new Response(null, { status: 303, headers: { ...headers, Location: result.location } });
  if (wantsJson) return Response.json(result.json, { status: result.status, headers });
  return new Response(result.json.message, {
    status: result.status,
    headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" },
  });
}
