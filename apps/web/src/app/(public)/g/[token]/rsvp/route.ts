import { safeErr } from "@app/core";
import { optionalMailDomain } from "@/lib/mail";
import { rsvpRequest } from "@/lib/public/rsvp-submit";
import { db, env, logger } from "@/lib/server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ token: string }> };

/** A guest without JS can still answer, so a malformed APP_MAIL_DOMAIN only skips the admins' mail (logged). */
function mailDomainOrNull(): string | null {
  try {
    return optionalMailDomain();
  } catch (err) {
    logger.error({ err: safeErr(err) }, "rsvp mail skipped: APP_MAIL_DOMAIN is malformed");
    return null;
  }
}

/** RSVP submit: plain form POST (303 back to the guest page) or `Accept: application/json` (invite.js). */
export async function POST(req: Request, { params }: Ctx): Promise<Response> {
  try {
    const { token } = await params;
    return await rsvpRequest(db, req, token, {
      now: new Date(),
      mailDomain: mailDomainOrNull(),
      baseUrl: env.BETTER_AUTH_URL,
      onMailCapped: (tenantId) => logger.warn({ tenantId }, "rsvp mail not queued: the daily limit is reached"),
    });
  } catch (err) {
    logger.error({ err: safeErr(err) }, "rsvp submit failed");
    // No `message`: invite.js then shows its own localized networkError text.
    return (req.headers.get("accept") ?? "").includes("application/json")
      ? Response.json({ ok: false, code: "internal" }, { status: 500, headers: { "Cache-Control": "no-store" } })
      : new Response("Internal error", { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
