import { entitlements } from "@app/app-config";
import { safeErr } from "@app/core";
import { pageResponse, renderPublicByToken } from "@/lib/public/invitation-page";
import { db, env, logger } from "@/lib/server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ token: string }> };

/** A guest's personal invitation with the RSVP form; `?lang` and `?rsvp` are read here. The token is never logged. */
export async function GET(req: Request, { params }: Ctx): Promise<Response> {
  try {
    const { token } = await params;
    const query = new URL(req.url).searchParams;
    const page = await renderPublicByToken(db, token, {
      lang: query.get("lang"),
      status: query.get("rsvp"),
      now: new Date(),
      baseUrl: env.BETTER_AUTH_URL,
      entitlements,
    });
    return pageResponse(page);
  } catch (err) {
    logger.error({ err: safeErr(err) }, "guest invitation failed");
    return new Response("Internal error", { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
