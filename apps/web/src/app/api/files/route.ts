import { filePurposeById, importById } from "@app/app-config";
import { storeUpload } from "@app/core/files";
import { safeErr } from "@app/core";
import { apiContext, fileDeps } from "@/lib/api-context";
import { apiErrorResponse } from "@/lib/api-auth";
import { logger } from "@/lib/server";

export const dynamic = "force-dynamic";

const bad = () => Response.json({ error: "invalid" }, { status: 400 });

/** Raw-body upload (server actions cap at 1 MB): name in X-File-Name (URI-encoded), type in Content-Type. */
export async function POST(req: Request): Promise<Response> {
  try {
    const ctx = await apiContext(req);
    const params = new URL(req.url).searchParams;
    const purposeId = params.get("purpose") ?? "";
    const importId = params.get("import");
    if (!filePurposeById(purposeId) || !req.body) return bad();

    // Members import without settings.manage: the chosen import's own action authorises the upload.
    let writeActionOverride: string | undefined;
    if (purposeId === "core.import") {
      const def = importId ? importById(importId) : undefined;
      if (!def) return bad();
      writeActionOverride = def.action;
    } else if (importId !== null) {
      return bad();
    }

    let originalName: string;
    try {
      originalName = decodeURIComponent(req.headers.get("x-file-name") ?? "");
    } catch {
      return bad();
    }
    const { fileId } = await storeUpload(
      ctx,
      fileDeps,
      purposeId,
      { body: req.body, originalName, declaredMime: req.headers.get("content-type") ?? "" },
      writeActionOverride ? { writeActionOverride } : undefined,
    );
    return Response.json({ fileId });
  } catch (err) {
    const res = apiErrorResponse(err);
    if (res) return res;
    logger.error({ err: safeErr(err) }, "file upload failed");
    return Response.json({ error: "internal" }, { status: 500 });
  }
}
