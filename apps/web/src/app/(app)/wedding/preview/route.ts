import { cookies } from "next/headers";
import { safeErr } from "@app/core";
import { getWedding, listEvents } from "@app/module-wedding";
import { pickLocale } from "@app/shared/locale";
import { LOCALE_COOKIE } from "@/i18n/locale-cookie";
import { apiErrorResponse } from "@/lib/api-auth";
import { apiContext } from "@/lib/api-context";
import { renderPreview } from "@/lib/preview";
import { logger } from "@/lib/server";

export const dynamic = "force-dynamic";

const notFound = () => Response.json({ error: "not_found" }, { status: 404, headers: { "Cache-Control": "no-store" } });

/** The couple's draft as a full HTML document (shown in the content page's iframe); wedding.read via getWedding. */
export async function GET(req: Request): Promise<Response> {
  try {
    const ctx = await apiContext(req);
    const wedding = await getWedding(ctx);
    if (!wedding) return notFound();
    const locale = pickLocale([(await cookies()).get(LOCALE_COOKIE)?.value], pickLocale([wedding.defaultLocale], "vi"));
    const out = renderPreview({ wedding, events: await listEvents(ctx), timeZone: ctx.timezone, locale, now: new Date() });
    if (out.status !== 200) return notFound();
    return new Response(out.html, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Robots-Tag": "noindex",
      },
    });
  } catch (err) {
    const res = apiErrorResponse(err);
    if (res) return res;
    logger.error({ err: safeErr(err) }, "wedding preview failed");
    return Response.json({ error: "internal" }, { status: 500 });
  }
}
