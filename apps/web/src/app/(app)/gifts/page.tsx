import { Banknote, Download, Gift, Landmark } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { hasFeature } from "@app/core";
import {
  GIFT_STATUSES,
  GIFTS_READ,
  GIFTS_RECORDS,
  GIFTS_WRITE,
  giftSummary,
  listGiftEntries,
  listImportBatches,
  type SummaryRow,
  type GiftStatus,
} from "@app/module-wedding/gifts";
import { Forbidden } from "@/components/forbidden";
import { EmptyState } from "@/components/patterns/empty-state";
import { PageHeader } from "@/components/patterns/page-header";
import { PlanNotice } from "@/components/plan-notice";
import { StatCard } from "@/components/patterns/stat-card";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Toolbar } from "@/components/patterns/toolbar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { appLocale } from "@/lib/app-locale";
import { getContext } from "@/lib/context";
import { xlsxLink } from "@/lib/export-links";
import { formatDate, formatMoney } from "@/lib/format";

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

const SIDE_BAR: Record<string, string> = {
  groom: "bg-chart-1",
  bride: "bg-chart-2",
  both: "bg-chart-3",
};
const METHOD_ICON = { transfer: Landmark, cash: Banknote } as const;

// Below md each row becomes a card; the explicit roles keep table semantics when display changes.
const cellClass =
  "max-md:flex max-md:items-center max-md:justify-between max-md:gap-3 max-md:whitespace-normal max-md:empty:hidden max-md:before:text-xs max-md:before:text-muted-foreground max-md:before:content-[attr(data-label)]";

export default async function GiftsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await getContext();
  if (!ctx.policy.can(ctx.role, GIFTS_READ)) return <Forbidden />;
  const canWrite = ctx.policy.can(ctx.role, GIFTS_WRITE);
  const canRecord = canWrite && (await hasFeature(ctx, GIFTS_RECORDS));
  const locale = await appLocale();
  const t = await getTranslations({ locale, namespace: "gifts" });
  const tw = await getTranslations({ locale, namespace: "wedding" });
  const q = await searchParams;
  const rawStatus = first(q.status);
  const status = (GIFT_STATUSES as readonly string[]).includes(rawStatus ?? "") ? (rawStatus as GiftStatus) : undefined;

  const tc = await getTranslations({ locale, namespace: "common" });
  // Undo is a delete, so without the plan the way to the import history stays.
  const historyOnly = canWrite && !canRecord && (await listImportBatches(ctx)).length > 0;
  const [summary, entries, xlsx, ledgerXlsx] = await Promise.all([
    giftSummary(ctx),
    listGiftEntries(ctx, { status }),
    xlsxLink(ctx, "gifts.all"),
    xlsxLink(ctx, "gifts.ledger"),
  ]);
  const ledgerDownload = ledgerXlsx && !ledgerXlsx.pro ? ledgerXlsx.href : null;
  const money = (totals: Record<string, number>) => {
    const parts = Object.entries(totals).map(([cur, amount]) => formatMoney(amount, cur));
    return parts.length > 0 ? parts.join(" + ") : "–";
  };
  const sideLabel = (key: string) =>
    key === "groom" || key === "bride" || key === "both" ? tw(`options.${key}`) : key;
  const counts = (r: SummaryRow) =>
    [
      [t("summary.invited"), r.invited],
      [t("summary.rsvpYes"), r.rsvpYes],
      [t("summary.attended"), r.attended],
      [t("summary.gifted"), r.gifted],
    ] as const;

  const currencies = Object.keys(summary.overall.totals);
  const mainCurrency = currencies[0];
  const overallMain = mainCurrency ? (summary.overall.totals[mainCurrency] ?? 0) : 0;

  const table = (
    rows: SummaryRow[],
    label: (key: string) => string,
    opts: { bars?: boolean; unknownTotals?: Record<string, number> },
  ) => (
    <Card className="py-0">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("tables.key")}</TableHead>
            {counts(summary.overall).map(([name]) => (
              <TableHead key={name}>{name}</TableHead>
            ))}
            <TableHead>{t("tables.totals")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => {
            const share =
              opts.bars && mainCurrency && overallMain > 0
                ? Math.min(100, ((r.totals[mainCurrency] ?? 0) / overallMain) * 100)
                : 0;
            return (
              <TableRow key={r.key}>
                <TableCell>{label(r.key)}</TableCell>
                {counts(r).map(([name, n]) => (
                  <TableCell key={name} className="tabular-nums">
                    {n}
                  </TableCell>
                ))}
                <TableCell className="tabular-nums">
                  {money(r.totals)}
                  {opts.bars && (
                    <span
                      aria-hidden
                      className="mt-1 block h-1.5 w-full min-w-24 overflow-hidden rounded-full bg-muted"
                    >
                      <span
                        className={`block h-full rounded-full ${SIDE_BAR[r.key] ?? "bg-chart-4"}`}
                        style={{ width: `${share}%` }}
                      />
                    </span>
                  )}
                </TableCell>
              </TableRow>
            );
          })}
          {opts.unknownTotals && Object.keys(opts.unknownTotals).length > 0 && (
            <TableRow>
              <TableCell>{t("summary.unknownGiver")}</TableCell>
              {counts(summary.overall).map(([name]) => (
                <TableCell key={name} className="text-muted-foreground">
                  –
                </TableCell>
              ))}
              <TableCell className="tabular-nums">{money(opts.unknownTotals)}</TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </Card>
  );

  // The hint points at the invitation content form, which only roles with wedding.write can edit.
  const accountsHint = ctx.policy.can(ctx.role, "wedding.write")
    ? t.rich("accountsHint", {
        link: (chunks) => (
          <Link href="/wedding/content" className="font-medium text-primary underline-offset-4 hover:underline">
            {chunks}
          </Link>
        ),
      })
    : undefined;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("title")}
        description={accountsHint}
        primary={
          canRecord && (
            <Button asChild>
              <Link href="/gifts/new">{t("add")}</Link>
            </Button>
          )
        }
        secondary={
          <>
            {historyOnly && (
              <Button asChild variant="outline">
                <Link href="/gifts/import">{t("import.history")}</Link>
              </Button>
            )}
            {canRecord && (
              <>
                <Button asChild variant="outline">
                  <Link href="/gifts/reception">{t("reception")}</Link>
                </Button>
                <Button asChild variant="outline">
                  <Link href="/gifts/import">{t("importStatement")}</Link>
                </Button>
                {summary.reviewCount > 0 && (
                  <Badge asChild variant="warning" className="h-8 px-3 text-sm">
                    <Link href="/gifts/review">
                      {t("review")} ({summary.reviewCount})
                    </Link>
                  </Badge>
                )}
              </>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline">
                  <Download aria-hidden />
                  {t("exportMenu")}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-auto min-w-44">
                {/* Plain anchors: the export is a file download, not an app page. */}
                <DropdownMenuItem asChild>
                  <a href="/api/exports/gifts.all?format=csv">{t("exportCsv")}</a>
                </DropdownMenuItem>
                {!ledgerDownload && (
                  <DropdownMenuItem asChild>
                    <a href="/api/exports/gifts.ledger?format=csv">{t("exportLedgerCsv")}</a>
                  </DropdownMenuItem>
                )}
                {/* One "Excel (Pro)" entry stands for both downloads. */}
                {xlsx && (
                  <DropdownMenuItem asChild>
                    {xlsx.pro ? (
                      <Link href={xlsx.href}>{tc("excelPro")}</Link>
                    ) : (
                      <a href={xlsx.href}>{t("exportXlsx")}</a>
                    )}
                  </DropdownMenuItem>
                )}
                {ledgerDownload && (
                  <DropdownMenuItem asChild>
                    <a href={ledgerDownload}>{t("exportLedger")}</a>
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      />

      {canWrite && !canRecord && <PlanNotice ctx={ctx} />}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {currencies.length === 0 ? (
          <StatCard label={t("summary.noTotal")} value="–" />
        ) : (
          currencies.map((cur) => (
            <StatCard
              key={cur}
              label={t("summary.total", { currency: cur })}
              value={formatMoney(summary.overall.totals[cur]!, cur)}
            />
          ))
        )}
        {counts(summary.overall).map(([name, n]) => (
          <StatCard key={name} label={name} value={n} />
        ))}
        {Object.keys(summary.unknownGiver).length > 0 && (
          <StatCard label={t("summary.unknownGiver")} value={money(summary.unknownGiver)} />
        )}
      </div>

      <Tabs defaultValue="side">
        <TabsList>
          <TabsTrigger value="side">{t("tables.bySide")}</TabsTrigger>
          <TabsTrigger value="group">{t("tables.byGroup")}</TabsTrigger>
        </TabsList>
        <TabsContent value="side">
          {table(summary.bySide, sideLabel, { bars: true, unknownTotals: summary.unknownGiver })}
        </TabsContent>
        <TabsContent value="group">
          {table(summary.byGroup, (k) => (k === "" ? t("tables.noGroup") : k), {})}
        </TabsContent>
      </Tabs>

      <Toolbar applyLabel={t("filters.apply")}>
        <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
          {t("filters.status")}
          <NativeSelect name="status" defaultValue={status ?? ""}>
            <option value="">{t("filters.all")}</option>
            {GIFT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`status.${s}`)}
              </option>
            ))}
          </NativeSelect>
        </label>
      </Toolbar>

      {entries.length === 0 ? (
        <EmptyState icon={Gift} title={t("title")} body={t("empty")} />
      ) : (
        <Card className="py-0">
          <Table role="table" className="max-md:block">
            <TableHeader role="rowgroup" className="max-md:hidden">
              <TableRow role="row">
                <TableHead role="columnheader">{t("columns.date")}</TableHead>
                <TableHead role="columnheader">{t("columns.guest")}</TableHead>
                <TableHead role="columnheader">{t("columns.payer")}</TableHead>
                <TableHead role="columnheader" className="text-right">
                  {t("columns.amount")}
                </TableHead>
                <TableHead role="columnheader">{t("columns.method")}</TableHead>
                <TableHead role="columnheader">{t("columns.status")}</TableHead>
                <TableHead role="columnheader">{t("columns.source")}</TableHead>
                {canWrite && <TableHead role="columnheader" />}
              </TableRow>
            </TableHeader>
            <TableBody role="rowgroup" className="max-md:block">
              {entries.map((e) => {
                const MethodIcon = METHOD_ICON[e.method as keyof typeof METHOD_ICON];
                return (
                  <TableRow
                    key={e.id}
                    role="row"
                    className="align-top max-md:flex max-md:flex-col max-md:gap-2 max-md:p-3"
                  >
                    <TableCell role="cell" data-label={t("columns.date")} className={cellClass}>
                      {e.receivedOn ? formatDate(e.receivedOn, ctx.timezone) : "–"}
                    </TableCell>
                    <TableCell role="cell" data-label={t("columns.guest")} className={cellClass}>
                      {e.guestName ? `${e.guestCode ?? ""} · ${e.guestName}` : "–"}
                    </TableCell>
                    {/* Statement text is untrusted: rendered as plain text only. */}
                    <TableCell role="cell" data-label={t("columns.payer")} className={`break-all ${cellClass}`}>
                      {e.payerName ?? "–"}
                    </TableCell>
                    <TableCell
                      role="cell"
                      data-label={t("columns.amount")}
                      className={`font-medium tabular-nums md:text-right ${cellClass}`}
                    >
                      {formatMoney(e.amount, e.currency)}
                    </TableCell>
                    <TableCell role="cell" data-label={t("columns.method")} className={cellClass}>
                      <span className="inline-flex items-center gap-1.5">
                        {MethodIcon && <MethodIcon aria-hidden className="size-4 text-muted-foreground" />}
                        {t(`method.${e.method as "cash" | "transfer" | "other"}`)}
                      </span>
                    </TableCell>
                    <TableCell role="cell" data-label={t("columns.status")} className={cellClass}>
                      <StatusBadge kind="gift" status={e.status as GiftStatus} label={t(`status.${e.status as GiftStatus}`)} />
                    </TableCell>
                    <TableCell role="cell" data-label={t("columns.source")} className={cellClass}>
                      <Badge variant="outline">{t(`source.${e.source as "manual" | "import"}`)}</Badge>
                    </TableCell>
                    {canWrite && (
                      <TableCell role="cell" className={cellClass}>
                        <Link href={`/gifts/${e.id}`} className="text-xs text-foreground underline underline-offset-4">
                          {t("edit")}
                        </Link>
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Card>
      )}
    </div>
  );
}
