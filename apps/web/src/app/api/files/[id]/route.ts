import { safeErr } from "@app/core";
import { MIME_SETS, getFileForDownload, softDeleteFile } from "@app/core/files";
import { apiContext, fileDeps } from "@/lib/api-context";
import { apiErrorResponse } from "@/lib/api-auth";
import { attachmentDisposition, inlineDisposition } from "@/lib/content-disposition";
import { parseRange } from "@/lib/range";
import { logger } from "@/lib/server";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Only types a browser cannot run as a page may render inline.
const INLINE_MIMES = new Set<string>([...MIME_SETS.audio, ...MIME_SETS.images]);

type Ctx = { params: Promise<{ id: string }> };

const notFound = () => Response.json({ error: "not_found" }, { status: 404 });

function fail(err: unknown, what: string): Response {
  const res = apiErrorResponse(err);
  if (res) return res;
  logger.error({ err: safeErr(err) }, what);
  return Response.json({ error: "internal" }, { status: 500 });
}

export async function GET(req: Request, { params }: Ctx): Promise<Response> {
  try {
    const { id } = await params;
    if (!UUID.test(id)) return notFound();
    const ctx = await apiContext(req);
    const file = await getFileForDownload(ctx, fileDeps, id);
    const { meta } = file;
    const inline = new URL(req.url).searchParams.get("inline") === "1" && INLINE_MIMES.has(meta.mime);

    // The stored (sniffed) type is the only Content-Type ever sent; nosniff keeps browsers to it.
    const headers = new Headers({
      "Content-Type": meta.mime,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
      "Content-Disposition": inline ? inlineDisposition(meta.originalName) : attachmentDisposition(meta.originalName),
      "Accept-Ranges": "bytes",
    });
    if (inline) headers.set("Content-Security-Policy", "sandbox");

    const range = parseRange(req.headers.get("range"), meta.sizeBytes);
    if (range === "invalid") {
      headers.set("Content-Range", `bytes */${meta.sizeBytes}`);
      return new Response(null, { status: 416, headers });
    }
    if (range) {
      headers.set("Content-Range", `bytes ${range.start}-${range.end}/${meta.sizeBytes}`);
      headers.set("Content-Length", String(range.end - range.start + 1));
      return new Response(await file.open(range), { status: 206, headers });
    }
    headers.set("Content-Length", String(meta.sizeBytes));
    return new Response(await file.open(), { status: 200, headers });
  } catch (err) {
    return fail(err, "file download failed");
  }
}

export async function DELETE(req: Request, { params }: Ctx): Promise<Response> {
  try {
    const { id } = await params;
    if (!UUID.test(id)) return notFound();
    const ctx = await apiContext(req);
    await softDeleteFile(ctx, fileDeps, id);
    return Response.json({ ok: true });
  } catch (err) {
    return fail(err, "file delete failed");
  }
}
