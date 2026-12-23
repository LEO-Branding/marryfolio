import { safeErr } from "@app/core";
import { sharedGiftQrResponse } from "@/lib/public/gift-qr-image";
import { db, logger } from "@/lib/server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ slug: string; index: string }> };

/** The generated VietQR image of one gift account on the shared invitation page. */
export async function GET(_req: Request, { params }: Ctx): Promise<Response> {
  try {
    const { slug, index } = await params;
    return await sharedGiftQrResponse(db, slug, index);
  } catch (err) {
    logger.error({ err: safeErr(err) }, "shared gift qr failed");
    return new Response("Internal error", { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
