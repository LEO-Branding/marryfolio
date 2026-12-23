import { safeErr } from "@app/core";
import { pageResponse, renderPublicBySlug } from "@/lib/public/invitation-page";
import { db, env, logger } from "@/lib/server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ slug: string }> };

/** The published invitation (no RSVP form); 404 for a draft, an unpublished wedding or an unknown slug. */
export async function GET(_req: Request, { params }: Ctx): Promise<Response> {
  try {
    const { slug } = await params;
    return pageResponse(await renderPublicBySlug(db, slug, { now: new Date(), baseUrl: env.BETTER_AUTH_URL }));
  } catch (err) {
    logger.error({ err: safeErr(err) }, "public invitation failed");
    return new Response("Internal error", { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
