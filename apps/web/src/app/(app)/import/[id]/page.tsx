import Link from "next/link";
import { notFound } from "next/navigation";
import { importById } from "@app/app-config";
import { NotFoundError, ValidationError, localize } from "@app/core";
import { MAX_COLUMNS, MAX_DATA_ROWS, previewImport, type ImportPreview } from "@app/core/import";
import { getTranslations } from "next-intl/server";
import { Forbidden } from "@/components/forbidden";
import { appLocale } from "@/lib/app-locale";
import { getContext } from "@/lib/context";
import type { Locale } from "@app/shared/locale";
import { errorMessage } from "@/lib/errors";
import { importDeps } from "@/lib/import-deps";
import { ConfirmForm, UploadForm } from "./import-forms";

const MAX_SHOWN_ERRORS = 50;

type Translate = Awaited<ReturnType<typeof getTranslations<"settings">>>;

function previewFailure(err: unknown, locale: Locale, t: Translate): string {
  if (err instanceof NotFoundError) return t("import.failure.notFound");
  if (err instanceof ValidationError) {
    const issues = err.issues;
    if (issues.some((i) => i.message === "too_many_rows")) return t("import.failure.tooManyRows", { max: String(MAX_DATA_ROWS) });
    if (issues.some((i) => i.message === "too_many_columns")) return t("import.failure.tooManyColumns", { max: String(MAX_COLUMNS) });
    const missing = issues.filter((i) => i.message === "missing_column").map((i) => i.path);
    if (missing.length > 0) return t("import.failure.missingColumns", { columns: missing.join(", ") });
    return t("import.failure.unsupported");
  }
  return errorMessage(err, locale);
}

export default async function ImportPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ file?: string }>;
}) {
  const importId = decodeURIComponent((await params).id);
  const { file: fileId } = await searchParams;
  const def = importById(importId);
  if (!def) notFound();
  const ctx = await getContext();
  const locale = await appLocale();
  const t = await getTranslations({ locale, namespace: "settings" });
  // "own" cells pass: the importer creates the rows.
  if (!ctx.policy.can(ctx.role, def.action, { ownsRecord: true })) return <Forbidden />;

  let preview: ImportPreview | null = null;
  let failure: string | null = null;
  if (fileId) {
    try {
      preview = await previewImport(ctx, importDeps, importId, fileId);
    } catch (err) {
      failure = previewFailure(err, locale, t);
    }
  }

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <Link href="/overview" className="text-sm text-zinc-500 hover:underline">
        {t("import.backToOverview")}
      </Link>
      <h1 className="text-xl font-semibold">{t("import.title", { name: localize(def.label, locale) })}</h1>
      <UploadForm importId={importId} />
      {failure && (
        <p role="alert" className="text-sm text-destructive">
          {failure}
        </p>
      )}
      {preview && fileId && (
        <section className="flex flex-col gap-3">
          <h2 className="font-medium">{t("import.preview")}</h2>
          <p className="text-sm">
            {t("import.summary", {
              total: String(preview.total),
              valid: String(preview.valid),
              errors: String(preview.errors.length),
            })}
          </p>
          {preview.errors.length > 0 && (
            <>
              <ul className="flex flex-col gap-1 text-sm text-destructive">
                {preview.errors.slice(0, MAX_SHOWN_ERRORS).map((e) => (
                  <li key={e.row}>
                    {t("import.rowError", {
                      row: String(e.row),
                      messages: e.issues.map((code) => t(`import.issues.${code}`)).join(", "),
                    })}
                  </li>
                ))}
              </ul>
              {preview.errors.length > MAX_SHOWN_ERRORS && (
                <p className="text-xs text-zinc-500">{t("import.onlyFirstErrors", { count: String(MAX_SHOWN_ERRORS) })}</p>
              )}
              <p className="text-sm">{t("import.fixAndReupload")}</p>
            </>
          )}
          <ConfirmForm importId={importId} fileId={fileId} valid={preview.errors.length === 0 && preview.total > 0} />
        </section>
      )}
    </div>
  );
}
