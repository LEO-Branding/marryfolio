import { NotFoundError, safeErr } from "@app/core";
import { getPublicFile } from "@app/core/files";
import { isPublishedWeddingImage } from "@app/module-wedding";
import { fileDeps } from "@/lib/api-context";
import { inlineDisposition } from "@/lib/content-disposition";
import { db, logger } from "@/lib/server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const notFound = () => Response.json({ error: "not_found" }, { status: 404, headers: { "Cache-Control": "no-store" } });

/** An image of a published invitation, for anyone; every other file id is 404 (see isPublishedWeddingImage). */
export async function GET(_req: Request, { params }: Ctx): Promise<Response> {
  try {
    const { id } = await params;
    if (!UUID.test(id)) return notFound();
    const file = await getPublicFile(db, fileDeps, id, (meta) => isPublishedWeddingImage(db, meta));
    const { meta } = file;
    return new Response(await file.open(), {
      headers: {
        // The stored (sniffed) type is the only Content-Type ever sent; nosniff and the sandbox keep it inert.
        "Content-Type": meta.mime,
        "Content-Length": String(meta.sizeBytes),
        "Content-Disposition": inlineDisposition(meta.originalName),
        "Cache-Control": "public, max-age=86400",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox",
      },
    });
  } catch (err) {
    if (err instanceof NotFoundError) return notFound();
    logger.error({ err: safeErr(err) }, "public file failed");
    return Response.json({ error: "internal" }, { status: 500 });
  }
}
