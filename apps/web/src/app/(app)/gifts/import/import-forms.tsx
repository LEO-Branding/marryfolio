"use client";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";
import { RefusalLink, Result } from "@/components/action-result";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { UploadError, uploadFile } from "@/lib/upload-client";
import { useActionForm } from "@/lib/use-action-form";
import { commitStatementAction, deleteBatchAction } from "../actions";

const SIDES = ["groom", "bride", "both"] as const;

export function UploadForm({ side }: { side: string }) {
  const t = useTranslations("gifts.import");
  const tErr = useTranslations("errors");
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const file = data.get("file");
    if (!(file instanceof File) || file.size === 0) {
      setError(t("chooseFile"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { fileId } = await uploadFile("gifts.statement", file);
      router.push(`/gifts/import?file=${fileId}&side=${encodeURIComponent(String(data.get("side")))}`);
    } catch (err) {
      setError(tErr(`upload.${err instanceof UploadError ? err.code : "failed"}`));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex max-w-xl flex-col gap-4">
      <label className="flex flex-col gap-1 text-sm">
        {t("sideLabel")}
        <NativeSelect name="side" defaultValue={side}>
          {SIDES.map((s) => (
            <option key={s} value={s}>
              {t(`side${s === "groom" ? "Groom" : s === "bride" ? "Bride" : "Both"}`)}
            </option>
          ))}
        </NativeSelect>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        {t("fileLabel")}
        <Input type="file" name="file" accept=".xlsx,.csv" className="h-auto py-1.5" />
      </label>
      <div>
        <Button disabled={busy} className="h-11 px-4 md:h-9">
          {busy ? t("uploading") : t("upload")}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}

export function ConfirmForm({ fileId, side, hint }: { fileId: string; side: string; hint: string }) {
  const t = useTranslations("gifts.import");
  const [state, formProps, pending] = useActionForm(commitStatementAction);
  return (
    <form {...formProps} className="flex flex-col gap-2">
      <input type="hidden" name="fileId" value={fileId} />
      <input type="hidden" name="side" value={side} />
      <p className="text-sm text-muted-foreground">{hint}</p>
      <div>
        <Button disabled={pending} className="h-11 px-4 md:h-9">
          {pending ? t("importing") : t("confirm")}
        </Button>
      </div>
      <Result state={state} />
      <RefusalLink state={state} />
    </form>
  );
}

export function UndoForm({ id }: { id: string }) {
  const t = useTranslations("gifts.import");
  const [state, formProps, pending] = useActionForm(deleteBatchAction, {
    confirm: t("confirmUndo"),
  });
  return (
    <form {...formProps} className="flex flex-col gap-1">
      <input type="hidden" name="id" value={id} />
      <Button type="submit" variant="destructive" disabled={pending} className="h-11 md:h-8">
        {t("undo")}
      </Button>
      <Result state={state} />
    </form>
  );
}
