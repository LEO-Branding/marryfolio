import { hasFeature, safeErr } from "@app/core";
import { GIFTS_GUEST_QR } from "@app/module-wedding/gifts";
import { apiErrorResponse } from "@/lib/api-auth";
import { apiContext } from "@/lib/api-context";
import { giftQrPayload } from "@/lib/gift-qr";
import { loadFilteredPrintSource } from "@/lib/print/load";
import { buildPrintDocument } from "@/lib/print/print-document";
import { parsePrintQuery } from "@/lib/print/print-query";
import { env, logger } from "@/lib/server";

export const dynamic = "force-dynamic";

const json = (status: number, error: string) => Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Printable cards (one guest or one part of the filtered list) as a single HTML document for the browser's print
 * dialog. Couple-only and behind guests.printSets via loadPrintSource: every card carries a guest's code and
 * personal link. The gift QR on a card also needs gifts.guestQr.
 */
export async function GET(req: Request): Promise<Response> {
  try {
    const query = parsePrintQuery(new URL(req.url).searchParams);
    if (query === null) return json(400, "bad_request");
    const ctx = await apiContext(req);
    const { source } = await loadFilteredPrintSource(ctx, { guestId: query.guestId, filter: query.filter });
    const giftQr = (await hasFeature(ctx, GIFTS_GUEST_QR)) ? giftQrPayload : () => null;
    const out = buildPrintDocument(source, {
      format: query.format,
      copy: query.copy,
      bleed: query.bleed,
      part: query.part,
      baseUrl: env.BETTER_AUTH_URL,
      now: new Date(),
      giftQr,
    });
    if (out.status === 404) return json(404, "not_found");
    if (out.status === 409) return json(409, out.reason);
    return new Response(out.html, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Robots-Tag": "noindex",
        // The cards carry personal-link tokens; outbound requests (fonts, images) must not receive this URL.
        "Referrer-Policy": "no-referrer",
        // Print templates carry no script. Served same-origin inside the signed-in app, so a renderer bug must
        // still not be able to run code with the couple's session.
        "Content-Security-Policy": "script-src 'none'; object-src 'none'; base-uri 'self'",
      },
    });
  } catch (err) {
    const res = apiErrorResponse(err);
    if (res) return res;
    logger.error({ err: safeErr(err) }, "print document failed");
    return json(500, "internal");
  }
}
