import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { hasFeature, ValidationError } from "@app/core";
import { GUEST_SIDES } from "@app/module-wedding";
import {
  GIFTS_RECORDS,
  GIFTS_WRITE,
  STATEMENT_HEADER_ALIASES,
  listImportBatches,
  previewStatement,
  type StatementPreview,
} from "@app/module-wedding/gifts";
import { Forbidden } from "@/components/forbidden";
import { PageHeader } from "@/components/patterns/page-header";
import { PlanNotice } from "@/components/plan-notice";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { appLocale } from "@/lib/app-locale";
import { fileDeps } from "@/lib/api-context";
import { getContext } from "@/lib/context";
import { formatDate, formatMoney } from "@/lib/format";
import { ConfirmForm, UndoForm, UploadForm } from "./import-forms";

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEADER_KEYS = ["date", "credit", "debit", "amount", "direction", "note", "ref", "payer"] as const;

// Below md each row becomes a labelled card; roles are explicit because display overrides drop the table semantics.
const cellClass =
  "max-md:flex max-md:items-center max-md:justify-between max-md:gap-3 max-md:whitespace-normal max-md:empty:hidden max-md:before:text-xs max-md:before:text-muted-foreground max-md:before:content-[attr(data-label)]";
const rowClass = "align-top max-md:flex max-md:flex-col max-md:gap-2 max-md:p-3";

export default async function ImportStatementPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await getContext();
  if (!ctx.policy.can(ctx.role, GIFTS_WRITE)) return <Forbidden />;
  // The history below stays without the plan: undoing an import is a delete.
  const canRecord = await hasFeature(ctx, GIFTS_RECORDS);
  const locale = await appLocale();
  const t = await getTranslations({ locale, namespace: "gifts" });
  const q = await searchParams;
  const fileId = first(q.file);
  const rawSide = first(q.side) ?? "both";
  const side = (GUEST_SIDES as readonly string[]).includes(rawSide) ? rawSide : "both";

  let preview: StatementPreview | null = null;
  let problem: string | null = null;
  if (canRecord && fileId && UUID_RE.test(fileId)) {
    try {
      preview = await previewStatement(ctx, fileDeps, fileId);
    } catch (err) {
      // Only a bad file is the user's to fix; anything else is a real failure for the error boundary.
      if (err instanceof ValidationError && err.issues.some((i) => i.message === "statement_header_not_found")) {
        problem = t("errors.headerNotFound");
      } else if (err instanceof ValidationError) {
        problem = t("import.unreadable");
      } else {
        throw err;
      }
    }
  }
  const batches = await listImportBatches(ctx);

  // Tone follows what the match found; a "code" hit without a linked guest still needs review.
  const matchStatusOf = (r: StatementPreview["rows"][number]) =>
    r.duplicate ? "none" : r.match.kind === "code" && !r.guestId ? "suggested" : r.match.kind;
  const statusOf = (r: StatementPreview["rows"][number]) =>
    r.duplicate ? "duplicate" : r.match.kind === "code" && r.guestId ? "matched" : "review";
  const counts = preview
    ? ([
        ["matched", preview.matched],
        ["review", preview.review],
        ["duplicates", preview.duplicates],
        ["skipped", preview.skipped],
        ["errors", preview.errors.length],
      ] as const)
    : [];

  return (
    <div className="flex flex-col gap-6">
      <Link
        href="/gifts"
        className="inline-flex min-h-11 items-center self-start text-sm text-muted-foreground hover:underline"
      >
        {t("back")}
      </Link>
      <PageHeader title={t("import.title")} description={t("import.intro")} />

      {canRecord ? (
        <>
          <Card>
            <CardContent className="flex flex-col gap-2">
              <UploadForm side={side} />
              <p className="text-xs text-muted-foreground">{t("import.xlsNote")}</p>
            </CardContent>
          </Card>

          <details open={problem !== null} className="max-w-2xl text-sm">
            <summary className="inline-flex min-h-11 cursor-pointer items-center font-medium">
              {t("import.headersTitle")}
            </summary>
            <p className="mt-2 text-xs text-muted-foreground">{t("import.headersHint")}</p>
            <dl className="mt-2 flex flex-col gap-1">
              {HEADER_KEYS.map((key) => (
                <div key={key} className="flex flex-col sm:flex-row sm:gap-2">
                  <dt className="font-medium sm:w-48">{t(`import.header.${key}`)}</dt>
                  <dd className="text-muted-foreground">{STATEMENT_HEADER_ALIASES[key].join(", ")}</dd>
                </div>
              ))}
            </dl>
          </details>
        </>
      ) : (
        <PlanNotice ctx={ctx} />
      )}

      {problem && (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      )}

      {preview && fileId && (
        <section className="flex flex-col gap-4">
          <h2 className="font-display text-lg font-semibold">{t("import.previewTitle", { file: preview.fileName })}</h2>
          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {counts.map(([key, n]) => (
              <Card key={key} size="sm">
                <CardContent>
                  <p className="text-xs text-muted-foreground">{t(`import.count.${key}`)}</p>
                  <p className="text-lg font-semibold tabular-nums">{n}</p>
                </CardContent>
              </Card>
            ))}
          </div>

          {preview.errors.length > 0 && (
            <div className="text-sm">
              <h3 className="font-medium">{t("import.errorsTitle")}</h3>
              <ul className="list-disc pl-5 text-destructive">
                {preview.errors.map((e) => (
                  <li key={`${e.line}-${e.message}`}>
                    {t("import.errorLine", {
                      line: e.line,
                      reason: t(`import.error.${e.message}`),
                    })}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {preview.rows.length > 0 && (
            <Card className="py-0">
              <Table role="table" className="max-md:block">
                <TableHeader role="rowgroup" className="max-md:hidden">
                  <TableRow role="row">
                    <TableHead role="columnheader">{t("import.columns.date")}</TableHead>
                    <TableHead role="columnheader">{t("import.columns.amount")}</TableHead>
                    <TableHead role="columnheader">{t("import.columns.payer")}</TableHead>
                    <TableHead role="columnheader">{t("import.columns.note")}</TableHead>
                    <TableHead role="columnheader">{t("import.columns.guest")}</TableHead>
                    <TableHead role="columnheader">{t("import.columns.status")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody role="rowgroup" className="max-md:block">
                  {preview.rows.map((r) => (
                    <TableRow key={r.line} role="row" className={rowClass}>
                      <TableCell role="cell" data-label={t("import.columns.date")} className={cellClass}>
                        {formatDate(r.date, ctx.timezone)}
                      </TableCell>
                      <TableCell
                        role="cell"
                        data-label={t("import.columns.amount")}
                        className={`tabular-nums ${cellClass}`}
                      >
                        {formatMoney(r.amount, "VND")}
                      </TableCell>
                      {/* Statement text is untrusted: rendered as plain text only. */}
                      <TableCell
                        role="cell"
                        data-label={t("import.columns.payer")}
                        className={`break-all ${cellClass}`}
                      >
                        {r.payerName ?? "–"}
                      </TableCell>
                      <TableCell
                        role="cell"
                        data-label={t("import.columns.note")}
                        className={`whitespace-normal break-all ${cellClass}`}
                      >
                        {r.note}
                      </TableCell>
                      <TableCell role="cell" data-label={t("import.columns.guest")} className={cellClass}>
                        {r.guestName ?? "–"}
                      </TableCell>
                      <TableCell role="cell" data-label={t("import.columns.status")} className={cellClass}>
                        <StatusBadge
                          kind="match"
                          status={matchStatusOf(r)}
                          label={t(`import.rowStatus.${statusOf(r)}`)}
                        />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          )}
          {preview.total > preview.rows.length && (
            <p className="text-xs text-muted-foreground">
              {t("import.shown", { shown: preview.rows.length, total: preview.total })}
            </p>
          )}

          <ConfirmForm
            fileId={fileId}
            side={side}
            hint={t("import.willSkip", {
              count: preview.skipped + preview.errors.length,
              duplicates: preview.duplicates,
            })}
          />
        </section>
      )}

      <section className="flex flex-col gap-2">
        <h2 className="font-display text-lg font-semibold">{t("import.history")}</h2>
        {batches.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("import.historyEmpty")}</p>
        ) : (
          <Card className="py-0">
            <Table role="table" className="max-md:block">
              <TableHeader role="rowgroup" className="max-md:hidden">
                <TableRow role="row">
                  <TableHead role="columnheader">{t("import.batch.file")}</TableHead>
                  <TableHead role="columnheader">{t("import.batch.date")}</TableHead>
                  <TableHead role="columnheader">{t("import.batch.entries")}</TableHead>
                  <TableHead role="columnheader">{t("import.batch.confirmed")}</TableHead>
                  <TableHead role="columnheader">{t("import.batch.review")}</TableHead>
                  <TableHead role="columnheader" />
                </TableRow>
              </TableHeader>
              <TableBody role="rowgroup" className="max-md:block">
                {batches.map((b) => (
                  <TableRow key={b.id} role="row" className={rowClass}>
                    <TableCell role="cell" data-label={t("import.batch.file")} className={`break-words ${cellClass}`}>
                      {b.fileName}
                    </TableCell>
                    <TableCell role="cell" data-label={t("import.batch.date")} className={cellClass}>
                      {formatDate(b.createdAt, ctx.timezone)}
                    </TableCell>
                    <TableCell
                      role="cell"
                      data-label={t("import.batch.entries")}
                      className={`tabular-nums ${cellClass}`}
                    >
                      {b.entries}
                    </TableCell>
                    <TableCell
                      role="cell"
                      data-label={t("import.batch.confirmed")}
                      className={`tabular-nums ${cellClass}`}
                    >
                      {b.confirmed}
                    </TableCell>
                    <TableCell
                      role="cell"
                      data-label={t("import.batch.review")}
                      className={`tabular-nums ${cellClass}`}
                    >
                      {b.review}
                    </TableCell>
                    <TableCell role="cell" className={cellClass}>
                      <UndoForm id={b.id} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        )}
      </section>
    </div>
  );
}
