import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { NotFoundError, hasFeature } from "@app/core";
import { getTemplate, listTemplates } from "@app/invitation-templates";
import { GUESTS_PRINT, GUESTS_PRINT_SETS } from "@app/module-wedding/print";
import { PageHeader } from "@/components/patterns/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Forbidden } from "@/components/forbidden";
import { PlanNotice } from "@/components/plan-notice";
import { appLocale } from "@/lib/app-locale";
import { NativeSelect } from "@/components/ui/native-select";
import { getContext } from "@/lib/context";
import { STATUS_FILTERS } from "@/lib/guest-filter";
import { loadFilteredPrintSource } from "@/lib/print/load";
import { partRange, printSummary, printTemplateOf } from "@/lib/print/print-document";
import { printPageView } from "@/lib/print/print-page-view";
import { parsePrintQueryLenient, printQueryString } from "@/lib/print/print-query";
import { PrintFrame } from "./print-frame";

const SIDES = ["groom", "bride", "both"] as const;
const labelClass = "flex flex-col gap-1 text-xs font-medium text-muted-foreground";

function toSearchParams(q: Record<string, string | string[] | undefined>): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(q)) {
    const v = Array.isArray(value) ? value[0] : value;
    if (v !== undefined && v !== "") params.set(key, v);
  }
  return params;
}

export default async function PrintPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await getContext();
  if (!ctx.policy.can(ctx.role, GUESTS_PRINT)) return <Forbidden />;
  const locale = await appLocale();
  const t = await getTranslations({ locale, namespace: "print" });
  const tg = await getTranslations({ locale, namespace: "guests" });
  const tw = await getTranslations({ locale, namespace: "wedding" });
  const header = (
    <>
      <Link href="/guests" className="text-sm text-muted-foreground hover:underline">
        {t("back")}
      </Link>
      <PageHeader title={t("title")} description={t("intro")} />
    </>
  );
  if (!(await hasFeature(ctx, GUESTS_PRINT_SETS))) {
    return (
      <div className="flex flex-col gap-4">
        {header}
        <PlanNotice ctx={ctx} />
      </div>
    );
  }
  const query = parsePrintQueryLenient(toSearchParams(await searchParams));
  const { source, groups } = await loadFilteredPrintSource(ctx, {
    guestId: query.guestId,
    filter: query.filter,
  }).catch((err: unknown) => {
    // A revoked or deleted guest's print link.
    if (err instanceof NotFoundError) notFound();
    throw err;
  });

  const found = printTemplateOf(source);
  if (!found.ok) {
    const printable = listTemplates()
      .filter((m) => getTemplate(m.id)?.print)
      .map((m) => m.name[locale])
      .join(", ");
    return (
      <div className="flex flex-col gap-4">
        {header}
        {found.reason === "not_published" ? (
          <p role="status" className="text-sm">
            {t("notPublished")}{" "}
            <Link href="/wedding" className="text-primary underline underline-offset-4">
              {t("goToWedding")}
            </Link>
          </p>
        ) : (
          <p role="status" className="text-sm">
            {t("noPrintTemplate", { templates: printable })}
          </p>
        )}
      </div>
    );
  }
  if (source.kind !== "ok") return null;

  const formats = found.template.print!.formats;
  const format = formats.includes(query.format) ? query.format : formats[0]!;
  const view = printPageView({
    copy: query.copy,
    format,
    templateShared: found.template.print!.shared,
    guestId: query.guestId,
  });
  const copy = view.shared ? "shared" : "guest";
  const summary = printSummary(source.guests);
  const part = Math.min(query.part, Math.max(summary.parts, 1));
  const base = { ...query, copy, format, part } as const;
  const documentUrl = `/guests/print/document?${printQueryString(base)}`;
  const range = partRange(part, summary.guests);

  return (
    <div className="flex flex-col gap-4">
      {header}

      <Card>
        <CardContent>
          <form method="get" className="flex flex-wrap items-end gap-3">
            {query.guestId && <input type="hidden" name="guest" value={query.guestId} />}
            <label className={labelClass}>
              {t("format.label")}
              <NativeSelect name="format" defaultValue={format}>
                {formats.map((f) => (
                  <option key={f} value={f}>
                    {t(`format.${f}`)}
                  </option>
                ))}
              </NativeSelect>
            </label>
            {view.showCopyChoice && (
              <label className={labelClass}>
                {t("copy.label")}
                <NativeSelect name="copy" defaultValue={copy}>
                  <option value="guest">{t("copy.guest")}</option>
                  <option value="shared">{t("copy.shared")}</option>
                </NativeSelect>
              </label>
            )}
            {view.showGuestControls && (
              <>
                <label className={labelClass}>
                  {tg("filters.side")}
                  <NativeSelect name="side" defaultValue={query.filter.side ?? ""}>
                    <option value="">{tg("filters.all")}</option>
                    {SIDES.map((s) => (
                      <option key={s} value={s}>
                        {tw(`options.${s}`)}
                      </option>
                    ))}
                  </NativeSelect>
                </label>
                <label className={labelClass}>
                  {tg("filters.group")}
                  <NativeSelect name="group" defaultValue={query.filter.group ?? ""}>
                    <option value="">{tg("filters.all")}</option>
                    {groups.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </NativeSelect>
                </label>
                <label className={labelClass}>
                  {tg("filters.status")}
                  <NativeSelect name="status" defaultValue={query.filter.status ?? ""}>
                    <option value="">{tg("filters.all")}</option>
                    {STATUS_FILTERS.map((s) => (
                      <option key={s} value={s}>
                        {tg(`status.${s}`)}
                      </option>
                    ))}
                  </NativeSelect>
                </label>
              </>
            )}
            <label className="flex h-8 items-center gap-2 text-sm">
              <input type="checkbox" name="bleed" value="1" defaultChecked={query.bleed} />
              {t(view.bleedLabel)}
            </label>
            <Button type="submit" variant="secondary">
              {t("show")}
            </Button>
          </form>
        </CardContent>
      </Card>

      {view.sharedUnsupported && (
        <p role="status" className="text-sm text-warning">
          {t("sharedUnsupported")}
        </p>
      )}

      {view.shared ? (
        <>
          <p className="max-w-3xl text-sm">{t("sharedIntro")}</p>
          <p className="max-w-3xl text-sm text-muted-foreground">{t("offsetHint")}</p>
          <p className="max-w-3xl text-sm text-muted-foreground">{t("pdfHint")}</p>
          <PrintFrame key={documentUrl} src={documentUrl} title={t("frameTitle")} printLabel={t("print")} />
        </>
      ) : summary.guests === 0 ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t("noGuests")}
        </p>
      ) : (
        <>
          <p className="text-sm">{t("summary", { cards: summary.guests, parts: summary.parts })}</p>
          {summary.withoutCode > 0 && (
            <p role="status" className="text-sm text-warning">
              {t("withoutCode", { count: summary.withoutCode })}
            </p>
          )}
          {summary.parts > 1 && (
            <nav className="flex flex-wrap gap-2 text-sm">
              {Array.from({ length: summary.parts }, (_, i) => i + 1).map((p) => {
                const r = partRange(p, summary.guests);
                const label = t("part", { part: p, from: r.from, to: r.to });
                return p === part ? (
                  <span
                    key={p}
                    aria-current="page"
                    className="inline-flex h-8 items-center rounded-lg border border-border bg-muted px-2.5 font-medium"
                  >
                    {label}
                  </span>
                ) : (
                  <Button key={p} asChild variant="outline">
                    <Link href={`/guests/print?${printQueryString({ ...base, part: p })}`}>{label}</Link>
                  </Button>
                );
              })}
            </nav>
          )}
          <p className="max-w-3xl text-sm text-muted-foreground">{t("pdfHint")}</p>
          <PrintFrame
            key={documentUrl}
            src={documentUrl}
            title={`${t("frameTitle")} (${range.from}–${range.to})`}
            printLabel={t("print")}
          />
        </>
      )}
    </div>
  );
}
