import { entitlements } from "@app/app-config";
import { safeErr } from "@app/core";
import { guestGiftQrResponse } from "@/lib/public/gift-qr-image";
import { db, logger } from "@/lib/server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ token: string }> };

/** The guest's gift VietQR image, shown on their invitation page. The token is never logged. */
export async function GET(_req: Request, { params }: Ctx): Promise<Response> {
  try {
    const { token } = await params;
    return await guestGiftQrResponse(db, token, entitlements);
  } catch (err) {
    logger.error({ err: safeErr(err) }, "guest gift qr failed");
    return new Response("Internal error", { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
