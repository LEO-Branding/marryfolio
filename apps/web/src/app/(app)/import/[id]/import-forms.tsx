"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Result } from "@/components/action-result";
import { useTranslations } from "next-intl";
import { UploadError, uploadFile } from "@/lib/upload-client";
import { useActionForm } from "@/lib/use-action-form";
import { commitImportAction } from "./actions";

export function UploadForm({ importId }: { importId: string }) {
  const router = useRouter();
  const t = useTranslations("settings");
  const tErr = useTranslations("errors");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const file = new FormData(e.currentTarget).get("file");
    if (!(file instanceof File) || file.size === 0) {
      setError(t("import.chooseFile"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { fileId } = await uploadFile("core.import", file, importId);
      router.push(`/import/${encodeURIComponent(importId)}?file=${fileId}`);
    } catch (err) {
      setError(tErr(`upload.${err instanceof UploadError ? err.code : "failed"}`));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <label className="flex flex-col gap-1 text-sm">
        {t("import.fileLabel")}
        <input type="file" name="file" accept=".xlsx,.csv" className="rounded border p-2" />
      </label>
      <div>
        <button disabled={busy} className="rounded border px-3 py-2 text-sm disabled:opacity-50">
          {busy ? t("import.uploading") : t("import.uploadAndPreview")}
        </button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}

export function ConfirmForm({ importId, fileId, valid }: { importId: string; fileId: string; valid: boolean }) {
  const t = useTranslations("settings");
  const [state, formProps, pending] = useActionForm(commitImportAction);
  return (
    <form {...formProps} className="flex flex-col gap-3">
      <input type="hidden" name="importId" value={importId} />
      <input type="hidden" name="fileId" value={fileId} />
      {state?.ok ? (
        <Link href="/overview" className="text-sm underline">
          {t("import.toOverview")}
        </Link>
      ) : (
        <div>
          <button disabled={pending || !valid} className="rounded border px-3 py-2 text-sm disabled:opacity-50">
            {pending ? t("import.importing") : t("import.confirm")}
          </button>
        </div>
      )}
      <Result state={state} />
    </form>
  );
}
