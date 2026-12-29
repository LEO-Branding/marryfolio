import { MoreHorizontal, Search, UserPlus } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import {
  eventLabel,
  getWedding,
  guestRsvpStatuses,
  listEvents,
  listGuests,
  type GuestRsvpStatus,
} from "@app/module-wedding";
import { GUESTS_PRINT } from "@app/module-wedding/print";
import { CopyLink } from "@/components/copy-link";
import { Forbidden } from "@/components/forbidden";
import { EmptyState } from "@/components/patterns/empty-state";
import { PageHeader } from "@/components/patterns/page-header";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Toolbar } from "@/components/patterns/toolbar";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { appLocale } from "@/lib/app-locale";
import { getContext } from "@/lib/context";
import { xlsxLink } from "@/lib/export-links";
import { filterGuests, STATUS_FILTERS } from "@/lib/guest-filter";
import { guestLink } from "@/lib/guest-link";
import { sortGuests } from "@/lib/guest-sort";
import { env } from "@/lib/server";
import { initials } from "@/lib/ui-logic";
import { AssignCodesForm, RevokeForm, RotateForm } from "./guest-forms";

const SIDES = ["groom", "bride", "both"] as const;
const SIDE_TEXT: Record<(typeof SIDES)[number], string> = {
  groom: "text-chart-1",
  bride: "text-chart-2",
  both: "text-chart-3",
};
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

const labelClass = "flex flex-col gap-1 text-xs font-medium text-muted-foreground";
// Below md each row becomes a card; the explicit roles keep table semantics when display changes.
const cellClass =
  "max-md:flex max-md:items-center max-md:justify-between max-md:gap-3 max-md:whitespace-normal max-md:empty:hidden max-md:before:text-xs max-md:before:text-muted-foreground max-md:before:content-[attr(data-label)]";

export default async function GuestsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await getContext();
  if (!ctx.policy.can(ctx.role, "guests.read")) return <Forbidden />;
  const canWrite = ctx.policy.can(ctx.role, "guests.write");
  const locale = await appLocale();
  const t = await getTranslations({ locale, namespace: "guests" });
  const tw = await getTranslations({ locale, namespace: "wedding" });
  const tp = await getTranslations({ locale, namespace: "print" });
  const tc = await getTranslations({ locale, namespace: "common" });
  const canPrint = ctx.policy.can(ctx.role, GUESTS_PRINT);
  const xlsx = await xlsxLink(ctx, "guests.all");
  const q = await searchParams;
  const filter = {
    side: first(q.side),
    group: first(q.group),
    status: first(q.status),
    q: first(q.q),
  };

  const all = await listGuests(ctx);
  const statuses: ReadonlyMap<string, GuestRsvpStatus> = ctx.policy.can(ctx.role, "rsvp.read")
    ? await guestRsvpStatuses(ctx)
    : new Map();
  // Every role with guests.read also has wedding.read, but gate anyway so the sort can never turn into a 403 page.
  const canReadWedding = ctx.policy.can(ctx.role, "wedding.read");
  const wedding = canReadWedding ? await getWedding(ctx) : null;
  const market = wedding?.market ?? null;
  const eventLabels = new Map((wedding ? await listEvents(ctx) : []).map((e) => [e.id, eventLabel(e, locale)]));
  const guests = sortGuests(filterGuests(all, statuses, filter), market);
  const missingCodes = all.some((g) => g.inviteCode === null);
  const groups = [...new Set(all.flatMap((g) => (g.groupLabel ? [g.groupLabel] : [])))].sort();

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={t("title")}
        count={all.length}
        primary={
          canWrite && (
            <Button asChild>
              <Link href="/guests/new">
                <UserPlus aria-hidden />
                {t("add")}
              </Link>
            </Button>
          )
        }
        secondary={
          canPrint && (
            <Button asChild variant="outline">
              <Link href="/guests/print">{tp("printLink")}</Link>
            </Button>
          )
        }
        overflow={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="icon" aria-label={tc("more")}>
                <MoreHorizontal aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-auto min-w-44">
              {canWrite && (
                <DropdownMenuItem asChild>
                  <Link href="/import/guests.create">{t("import")}</Link>
                </DropdownMenuItem>
              )}
              {/* Plain anchors: the export is a file download, not an app page. */}
              <DropdownMenuItem asChild>
                <a href="/api/exports/guests.all?format=csv">{t("exportCsv")}</a>
              </DropdownMenuItem>
              {xlsx && (
                <DropdownMenuItem asChild>
                  {xlsx.pro ? (
                    <Link href={xlsx.href}>{tc("excelPro")}</Link>
                  ) : (
                    <a href={xlsx.href}>{t("exportXlsx")}</a>
                  )}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />
      <p className="max-w-3xl text-sm text-muted-foreground">{canWrite ? t("intro") : t("noLinkAccess")}</p>

      {canWrite && missingCodes && <AssignCodesForm />}

      <Toolbar applyLabel={t("filters.apply")}>
        <label className={`${labelClass} w-full sm:w-64`}>
          {t("filters.search")}
          <span className="relative">
            <Search
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input type="search" name="q" defaultValue={filter.q} maxLength={100} className="pl-8" />
          </span>
        </label>
        <label className={labelClass}>
          {t("filters.side")}
          <NativeSelect name="side" defaultValue={filter.side}>
            <option value="">{t("filters.all")}</option>
            {SIDES.map((s) => (
              <option key={s} value={s}>
                {tw(`options.${s}`)}
              </option>
            ))}
          </NativeSelect>
        </label>
        <label className={labelClass}>
          {t("filters.group")}
          <NativeSelect name="group" defaultValue={filter.group}>
            <option value="">{t("filters.all")}</option>
            {groups.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </NativeSelect>
        </label>
        <label className={labelClass}>
          {t("filters.status")}
          <NativeSelect name="status" defaultValue={filter.status}>
            <option value="">{t("filters.all")}</option>
            {STATUS_FILTERS.map((s) => (
              <option key={s} value={s}>
                {t(`status.${s}`)}
              </option>
            ))}
          </NativeSelect>
        </label>
      </Toolbar>

      {all.length === 0 ? (
        <EmptyState icon={UserPlus} title={t("title")} body={t("empty")} />
      ) : guests.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("noMatch")}</p>
      ) : (
        <Card className="py-0">
          <Table role="table" className="max-md:block">
            <TableHeader role="rowgroup" className="max-md:hidden">
              <TableRow role="row">
                <TableHead role="columnheader">{t("columns.name")}</TableHead>
                <TableHead role="columnheader">{t("columns.code")}</TableHead>
                <TableHead role="columnheader">{t("columns.side")}</TableHead>
                <TableHead role="columnheader">{t("columns.group")}</TableHead>
                <TableHead role="columnheader">{t("columns.party")}</TableHead>
                <TableHead role="columnheader">{t("columns.events")}</TableHead>
                <TableHead role="columnheader">{t("columns.status")}</TableHead>
                {canWrite && <TableHead role="columnheader">{t("columns.link")}</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody role="rowgroup" className="max-md:block">
              {guests.map((g) => {
                const side = g.side as (typeof SIDES)[number];
                const rowLabels = g.eventIds.flatMap((id) => (eventLabels.has(id) ? [eventLabels.get(id)!] : []));
                return (
                  <TableRow
                    key={g.id}
                    role="row"
                    className="align-top max-md:flex max-md:flex-col max-md:gap-2 max-md:p-3"
                  >
                    <TableCell role="cell" className={`${cellClass} max-md:justify-start`}>
                      <Link
                        href={`/guests/${g.id}`}
                        className="flex items-center gap-2 font-medium text-foreground underline-offset-4 hover:underline"
                      >
                        <Avatar size="sm">
                          <AvatarFallback aria-hidden>{initials(g.displayName)}</AvatarFallback>
                        </Avatar>
                        {g.displayName}
                      </Link>
                    </TableCell>
                    <TableCell role="cell" data-label={t("columns.code")} className={`font-mono ${cellClass}`}>
                      {g.inviteCode && (
                        <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs">{g.inviteCode}</span>
                      )}
                    </TableCell>
                    <TableCell role="cell" data-label={t("columns.side")} className={cellClass}>
                      <Badge variant="outline" className={SIDE_TEXT[side] ?? ""}>
                        {tw(`options.${side}`)}
                      </Badge>
                    </TableCell>
                    <TableCell role="cell" data-label={t("columns.group")} className={cellClass}>
                      {g.groupLabel ?? ""}
                    </TableCell>
                    <TableCell role="cell" data-label={t("columns.party")} className={cellClass}>
                      {g.partyCap}
                    </TableCell>
                    <TableCell role="cell" data-label={t("columns.events")} className={cellClass}>
                      <span className="flex flex-wrap gap-1 md:max-w-56">
                        {rowLabels.length === 0
                          ? g.eventIds.length
                          : rowLabels.map((l) => (
                              <Badge key={l} variant="secondary">
                                {l}
                              </Badge>
                            ))}
                      </span>
                    </TableCell>
                    <TableCell role="cell" data-label={t("columns.status")} className={cellClass}>
                      {g.revokedAt ? (
                        <StatusBadge kind="rsvp" status="revoked" label={t("status.revoked")} />
                      ) : (
                        <StatusBadge
                          kind="rsvp"
                          status={statuses.get(g.id) ?? "pending"}
                          label={t(`status.${statuses.get(g.id) ?? "pending"}`)}
                        />
                      )}
                    </TableCell>
                    {canWrite && (
                      <TableCell role="cell" className={`flex flex-wrap items-center gap-2 md:min-w-72 ${cellClass}`}>
                        {g.revokedAt === null && g.token !== undefined ? (
                          <>
                            <CopyLink link={guestLink(env.BETTER_AUTH_URL, g.token)} />
                            <div className="flex gap-2">
                              <RotateForm id={g.id} />
                              <RevokeForm id={g.id} />
                            </div>
                          </>
                        ) : (
                          <span className="text-xs text-muted-foreground">{t("revokedNote")}</span>
                        )}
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
