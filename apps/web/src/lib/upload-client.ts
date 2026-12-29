export type UploadErrorCode = "quota" | "tooLarge" | "unsupported" | "demo" | "plan" | "failed";

/** A failed upload; `code` is an `errors.upload` message key the calling component translates. */
export class UploadError extends Error {
  constructor(readonly code: UploadErrorCode) {
    super(`upload failed: ${code}`);
    this.name = "UploadError";
  }
}

/** Browser side of POST /api/files: the raw file as the body (server actions cap at 1 MB). `importId` selects the import whose action authorises a core.import upload. */
export async function uploadFile(purpose: string, file: File, importId?: string): Promise<{ fileId: string }> {
  const query = `purpose=${encodeURIComponent(purpose)}${importId ? `&import=${encodeURIComponent(importId)}` : ""}`;
  const res = await fetch(`/api/files?${query}`, {
    method: "POST",
    body: file,
    headers: {
      "Content-Type": file.type || "application/octet-stream",
      "X-File-Name": encodeURIComponent(file.name),
    },
  });
  if (res.status === 413) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new UploadError(body?.error === "quota_exceeded" ? "quota" : "tooLarge");
  }
  if (res.status === 415) throw new UploadError("unsupported");
  if (res.status === 403) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    if (body?.error === "demo_blocked") throw new UploadError("demo");
    if (body?.error === "feature_not_in_plan") throw new UploadError("plan");
  }
  if (!res.ok) throw new UploadError("failed");
  return (await res.json()) as { fileId: string };
}
