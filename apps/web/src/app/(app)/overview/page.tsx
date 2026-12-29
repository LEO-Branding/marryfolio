import Link from "next/link";
import type { ReactNode } from "react";
import { AlertCircle, HeartHandshake } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { eventLabel, formatDateLabel, getWedding, listEvents, rsvpSummary } from "@app/module-wedding";
import { getBudget } from "@app/module-wedding/budget";
import { GIFTS_RECORDS, giftSummary } from "@app/module-wedding/gifts";
import { listScheduleItems } from "@app/module-wedding/schedule";
import { hasFeature } from "@app/core";
import { todayIn } from "@app/shared/dates";
import { Forbidden } from "@/components/forbidden";
import { EmptyState } from "@/components/patterns/empty-state";
import { PageHeader } from "@/components/patterns/page-header";
import { ProgressRing } from "@/components/patterns/progress-ring";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { appLocale } from "@/lib/app-locale";
import { getContext } from "@/lib/context";
import { formatDateTimeFor, formatMoney } from "@/lib/format";
import { attentionItems, mainEvent, overviewTiles, rsvpFocus, upcomingItems } from "@/lib/overview";

const linkClass = "mt-auto pt-1 text-sm font-medium text-primary underline-offset-4 hover:underline";

function Tile({ title, className, children }: { title: string; className?: string; children: ReactNode }) {
  return (
    <Card className={`gap-2 px-4 ${className ?? ""}`}>
      <h2 className="text-sm font-medium text-muted-foreground">{title}</h2>
      {children}
    </Card>
  );
}

export default async function OverviewPage() {
  const ctx = await getContext();
  const can = (action: string) => ctx.policy.can(ctx.role, action);
  if (!can("wedding.read")) return <Forbidden />;

  const locale = await appLocale();
  const ta = await getTranslations({ locale, namespace: "auth" });
  const t = await getTranslations({ locale, namespace: "overview" });
  const tw = await getTranslations({ locale, namespace: "wedding" });
  const tg = await getTranslations({ locale, namespace: "guests" });
  const wedding = await getWedding(ctx);
  const tenantName = ctx.tenants.find((tenant) => tenant.tenantId === ctx.tenantId)?.name ?? "";
  const greeting = t("greeting", { name: wedding?.title || tenantName });

  if (!wedding) {
    return (
      <div className="flex flex-col gap-4">
        <PageHeader title={greeting} description={ta("shell.overview")} />
        <EmptyState
          icon={HeartHandshake}
          title={t("noWedding.title")}
          body={can("wedding.write") ? t("noWedding.body") : t("noWedding.noPermission")}
          action={
            can("wedding.write") && (
              <Link href="/wedding/setup" className={buttonVariants()}>
                {t("noWedding.cta")}
              </Link>
            )
          }
        />
      </div>
    );
  }

  const now = new Date();
  // Each read runs only when its tile is allowed: money is never fetched for a role that cannot see it.
  const tiles = overviewTiles(can);
  const has = (tile: (typeof tiles)[number]) => tiles.includes(tile);
  const [events, rsvpRows, gifts, budget, scheduleItems] = await Promise.all([
    has("countdown") ? listEvents(ctx) : [],
    has("rsvp") ? rsvpSummary(ctx) : null,
    has("gifts") ? giftSummary(ctx) : null,
    has("budget") ? getBudget(ctx) : null,
    has("schedule") ? listScheduleItems(ctx) : null,
  ]);

  // The RSVP tile also reads events for its focus event; every role that sees the overview has wedding.read, so the
  // countdown gate covers it.
  const main = mainEvent(events, ctx.timezone, now);
  const money = (totals: Record<string, number>) => {
    const parts = Object.entries(totals).map(([cur, amount]) => formatMoney(amount, cur));
    return parts.length > 0 ? parts.join(" + ") : "–";
  };
  const sideLabel = (key: string) => (key === "groom" || key === "bride" || key === "both" ? tw(`options.${key}`) : key);

  const focus = rsvpRows ? rsvpFocus(rsvpRows, main?.event.id ?? null) : null;
  const focusEvent = focus ? events.find((e) => e.id === focus.eventId) : undefined;
  const upcoming = scheduleItems ? upcomingItems(scheduleItems, now) : [];

  const giftRecords = gifts !== null && (await hasFeature(ctx, GIFTS_RECORDS));
  const attention = attentionItems({ reviewCount: gifts?.reviewCount ?? null, pending: focus?.pending ?? null }, can, {
    giftRecords,
  });
  const answered = focus ? focus.attending + focus.declined : 0;
  const total = focus ? answered + focus.pending : 0;
  const budgetShare = budget && budget.totals.total.estimate > 0 ? Math.min(1, budget.totals.total.paid / budget.totals.total.estimate) : 0;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={greeting}
        description={ta("shell.overview")}
        primary={
          can("guests.write") && (
            <Link href="/guests/new" className={buttonVariants()}>
              {tg("add")}
            </Link>
          )
        }
      />

      {attention.length > 0 && (
        <ul className="flex flex-col gap-1 rounded-xl bg-warning/10 px-4 py-3 text-sm sm:flex-row sm:flex-wrap sm:gap-x-6">
          {attention.map((i) => (
            <li key={i.key} className="flex items-center gap-2">
              <AlertCircle aria-hidden className="size-4 shrink-0 text-warning" />
              <Link href={i.href} className="font-medium text-foreground underline-offset-4 hover:underline">
                {t(`attention.${i.key}`, { n: i.n })}
              </Link>
            </li>
          ))}
        </ul>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {has("countdown") && (
          <Card className="gap-2 px-4 sm:col-span-2 lg:col-span-4">
            <h2 className="text-sm font-medium text-muted-foreground">{t("countdown.title")}</h2>
            {main ? (
              <div className="flex flex-col gap-2 lg:flex-row lg:items-end lg:justify-between">
                <p className="font-display text-5xl leading-tight font-semibold break-words text-primary sm:text-6xl lg:text-4xl">
                  {main.daysLeft === 0 ? t("countdown.today") : t("countdown.daysLeft", { n: main.daysLeft })}
                </p>
                <div className="flex flex-col gap-2 lg:items-end lg:gap-0.5 lg:text-right">
                  <p className="font-medium break-words text-foreground">{eventLabel(main.event, locale)}</p>
                  <p className="break-words text-muted-foreground">
                    {formatDateLabel(todayIn(ctx.timezone, main.event.startsAt), locale)}
                  </p>
                  <p className="font-display break-words text-muted-foreground">{wedding.title}</p>
                </div>
              </div>
            ) : events.length > 0 ? (
              <p className="font-display text-3xl font-semibold text-foreground">{t("countdown.past")}</p>
            ) : (
              <>
                <p className="text-foreground">{t("countdown.noEvents")}</p>
                {can("wedding.write") && (
                  <Link href="/wedding" className={linkClass}>
                    {t("countdown.manage")}
                  </Link>
                )}
              </>
            )}
          </Card>
        )}

        {/* Below sm the two small tiles sit side by side; from sm up the wrapper vanishes so they join the grid. */}
        <div className={`grid gap-4 sm:contents ${rsvpRows && gifts ? "grid-cols-2" : ""}`}>
          {rsvpRows && (
            <Tile title={t("rsvp.title")}>
              {focus ? (
                <>
                  <div className="flex items-center gap-3">
                    <ProgressRing value={total > 0 ? answered / total : 0} label={t("rsvp.title")} size={56} />
                    <p className="font-display text-2xl font-semibold tabular-nums text-foreground">
                      {answered}/{total}
                    </p>
                  </div>
                  {focusEvent && <p className="text-sm break-words text-muted-foreground">{eventLabel(focusEvent, locale)}</p>}
                  <ul className="flex flex-wrap gap-x-4 gap-y-1">
                    <li>{t("rsvp.attending")}: <span className="tabular-nums">{focus.attending}</span></li>
                    <li>{t("rsvp.declined")}: <span className="tabular-nums">{focus.declined}</span></li>
                    <li>{t("rsvp.pending")}: <span className="tabular-nums">{focus.pending}</span></li>
                  </ul>
                  <p className="text-muted-foreground">{t("rsvp.seats", { n: focus.adults + focus.children })}</p>
                </>
              ) : (
                <p className="text-muted-foreground">{t("rsvp.empty")}</p>
              )}
              <Link href="/rsvp" className={linkClass}>
                {t("rsvp.open")}
              </Link>
            </Tile>
          )}

          {gifts && (
            <Tile title={t("gifts.title")}>
              <p className="font-display text-xl font-semibold break-words tabular-nums text-foreground">{money(gifts.overall.totals)}</p>
              <p className="text-muted-foreground">{t("gifts.gifted", { n: gifts.overall.gifted })}</p>
              <ul className="hidden flex-col gap-1 sm:flex">
                {gifts.bySide.map((r) => (
                  <li key={r.key} className="flex flex-wrap justify-between gap-x-3">
                    <span>{sideLabel(r.key)}</span>
                    <span className="break-words tabular-nums">{money(r.totals)}</span>
                  </li>
                ))}
                {Object.keys(gifts.unknownGiver).length > 0 && (
                  <li className="flex flex-wrap justify-between gap-x-3">
                    <span>{t("gifts.unknownGiver")}</span>
                    <span className="break-words tabular-nums">{money(gifts.unknownGiver)}</span>
                  </li>
                )}
              </ul>
              <Link href="/gifts" className={linkClass}>
                {t("gifts.open")}
              </Link>
            </Tile>
          )}
        </div>

        {budget && (
          <Tile title={t("budget.title")}>
            <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
              <div className="h-full rounded-full bg-accent-decor" style={{ width: `${Math.round(budgetShare * 100)}%` }} />
            </div>
            <ul className="flex flex-col gap-1">
              {(
                [
                  ["estimate", budget.totals.total.estimate],
                  ["paid", budget.totals.total.paid],
                  ["outstanding", budget.totals.total.outstanding],
                ] as const
              ).map(([key, amount]) => (
                <li key={key} className="flex flex-wrap justify-between gap-x-3">
                  <span className="text-muted-foreground">{t(`budget.${key}`)}</span>
                  <span className="break-words tabular-nums">{formatMoney(amount, budget.currency)}</span>
                </li>
              ))}
            </ul>
            <Link href="/budget" className={linkClass}>
              {t("budget.open")}
            </Link>
          </Tile>
        )}

        {scheduleItems && (
          <Tile title={t("schedule.title")}>
            {upcoming.length === 0 ? (
              <p className="text-muted-foreground">{t("schedule.empty")}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {upcoming.map((i) => (
                  <li key={i.id} className="flex flex-col">
                    <span className="font-medium break-words">{i.title}</span>
                    <span className="break-words text-muted-foreground">
                      {formatDateTimeFor(i.startsAt, ctx.timezone, locale)}
                      {i.place ? ` · ${i.place}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <Link href="/schedule" className={linkClass}>
              {t("schedule.open")}
            </Link>
          </Tile>
        )}
      </div>
    </div>
  );
}