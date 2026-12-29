import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { eventLabel, getWedding, listEvents, type EventKind, type Market } from "@app/module-wedding";
import {
  SCHEDULE_READ,
  SCHEDULE_WRITE,
  groupScheduleByDay,
  hasSchedulePreset,
  listScheduleItems,
  type ScheduleItem,
} from "@app/module-wedding/schedule";
import { Forbidden } from "@/components/forbidden";
import { appLocale } from "@/lib/app-locale";
import { getContext } from "@/lib/context";
import { xlsxLink } from "@/lib/export-links";
import { toZonedInput } from "@/lib/zoned-time";
import { PrintButton } from "./print-button";
import { ApplyPresetForm, DeleteScheduleItemForm, ScheduleItemForm, type EventOption } from "./schedule-forms";

const SIDES = ["groom", "bride", "both"] as const;
type Side = (typeof SIDES)[number];

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

function timeRange(item: ScheduleItem, timeZone: string): string {
  const time = (d: Date) => toZonedInput(d, timeZone).slice(11);
  return item.endsAt ? `${time(item.startsAt)} – ${time(item.endsAt)}` : time(item.startsAt);
}

export default async function SchedulePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await getContext();
  if (!ctx.policy.can(ctx.role, SCHEDULE_READ)) return <Forbidden />;
  const wedding = await getWedding(ctx);
  if (!wedding) redirect("/wedding/setup");
  const locale = await appLocale();
  const t = await getTranslations({ locale, namespace: "schedule" });
  const tc = await getTranslations({ locale, namespace: "common" });
  const xlsx = await xlsxLink(ctx, "schedule.all");
  const canWrite = ctx.policy.can(ctx.role, SCHEDULE_WRITE);

  const events = await listEvents(ctx);
  const eventOptions: EventOption[] = events.map((e) => ({ id: e.id, label: eventLabel(e, locale) }));
  const params = await searchParams;
  // Invalid filter values are ignored rather than shown as an error: the page is a bookmarkable link.
  const eventParam = first(params.event);
  const sideParam = first(params.side);
  const eventId = events.find((e) => e.id === eventParam)?.id;
  const side: Side | undefined = SIDES.find((s) => s === sideParam);

  const items = await listScheduleItems(ctx, { eventId, side });
  const days = groupScheduleByDay(items, { timeZone: ctx.timezone, market: wedding.market as Market, locale });

  // Presets are offered per event that has no items at all, regardless of the active filter.
  const allItems = eventId === undefined && side === undefined ? items : await listScheduleItems(ctx);
  const withItems = new Set(allItems.map((i) => i.eventId));
  const presetEvents = events.filter((e) => !withItems.has(e.id) && hasSchedulePreset(e.kind as EventKind));

  const toValues = (i: ScheduleItem) => ({
    id: i.id,
    eventId: i.eventId ?? "",
    startsAt: toZonedInput(i.startsAt, ctx.timezone),
    endsAt: i.endsAt ? toZonedInput(i.endsAt, ctx.timezone) : "",
    title: i.title,
    place: i.place ?? "",
    owners: i.owners ?? "",
    side: i.side,
    auspiciousNote: i.auspiciousNote ?? "",
    notes: i.notes ?? "",
  });
  const eventName = new Map(eventOptions.map((e) => [e.id, e.label]));

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold">{t("title")}</h1>
        <p className="text-sm text-zinc-500 print:hidden">{t("intro", { tz: ctx.timezone })}</p>
      </div>

      <div className="flex flex-wrap items-end gap-3 print:hidden">
        <form className="flex min-w-0 max-w-full flex-wrap items-end gap-3">
          <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
            {t("filterEvent")}
            <select name="event" defaultValue={eventId ?? ""} className="w-full min-w-0 rounded border p-2">
              <option value="">{t("allEvents")}</option>
              {eventOptions.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
            {t("filterSide")}
            <select name="side" defaultValue={side ?? ""} className="w-full min-w-0 rounded border p-2">
              <option value="">{t("allSides")}</option>
              {SIDES.map((s) => (
                <option key={s} value={s}>
                  {t(`sides.${s}`)}
                </option>
              ))}
            </select>
          </label>
          <button className="rounded border px-3 py-2 text-sm">{t("filter")}</button>
        </form>
        <PrintButton label={t("print")} />
        <a href="/api/exports/schedule.all?format=csv" className="rounded border px-3 py-2 text-sm">
          {t("exportCsv")}
        </a>
        {xlsx &&
          (xlsx.pro ? (
            <Link href={xlsx.href} className="rounded border px-3 py-2 text-sm">
              {tc("excelPro")}
            </Link>
          ) : (
            <a href={xlsx.href} className="rounded border px-3 py-2 text-sm">
              {t("exportXlsx")}
            </a>
          ))}
      </div>

      {!canWrite && <p className="text-sm text-zinc-500 print:hidden">{t("readOnly")}</p>}
      {days.length === 0 && <p className="text-sm text-zinc-500">{t("empty")}</p>}

      {days.map((day) => (
        <section key={day.date} className="flex flex-col gap-3">
          <h2 className="flex flex-wrap items-baseline gap-x-3 border-b border-zinc-200 pb-1 font-medium dark:border-zinc-800">
            <span>{day.dateLabel}</span>
            {day.lunarLabel && <span className="text-sm font-normal text-zinc-500">{day.lunarLabel}</span>}
            {day.rokuyo && (
              <span
                className={
                  day.taian
                    ? "rounded bg-amber-100 px-2 text-sm font-semibold text-amber-900 print:border"
                    : "text-sm font-normal text-zinc-500"
                }
              >
                {day.rokuyo}
                {day.taian && t("taian") !== day.rokuyo ? ` (${t("taian")})` : ""}
              </span>
            )}
          </h2>
          <ul className="flex flex-col gap-3">
            {day.items.map((item) => (
              <li key={item.id} className="flex flex-col gap-2 break-inside-avoid">
                <div className="flex flex-wrap gap-x-4 gap-y-1">
                  <div className="w-28 shrink-0 text-sm font-medium tabular-nums">{timeRange(item, ctx.timezone)}</div>
                  <div className="flex min-w-0 flex-1 basis-40 flex-col gap-0.5 break-words text-sm">
                    <div className="font-medium">{item.title}</div>
                    <div className="text-zinc-600 dark:text-zinc-400">
                      {[
                        item.eventId ? eventName.get(item.eventId) : null,
                        item.place,
                        item.owners,
                        t(`sides.${item.side}`),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                    {item.auspiciousNote && <div>{item.auspiciousNote}</div>}
                    {item.notes && <div className="whitespace-pre-line text-zinc-600 dark:text-zinc-400">{item.notes}</div>}
                  </div>
                </div>
                {canWrite && (
                  <details className="sm:ml-32 print:hidden">
                    <summary className="cursor-pointer text-sm text-zinc-500">{t("edit")}</summary>
                    <div className="mt-2 flex flex-col gap-3">
                      <ScheduleItemForm events={eventOptions} item={toValues(item)} />
                      <DeleteScheduleItemForm id={item.id} />
                    </div>
                  </details>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}

      {canWrite && presetEvents.length > 0 && (
        <section className="flex flex-col gap-3 rounded border border-zinc-200 p-4 print:hidden dark:border-zinc-800">
          {presetEvents.map((e) => (
            <div key={e.id} className="flex flex-wrap items-center gap-3 text-sm">
              <span>{eventLabel(e, locale)}</span>
              <ApplyPresetForm eventId={e.id} />
            </div>
          ))}
        </section>
      )}

      {canWrite && (
        <section className="flex flex-col gap-3 rounded border border-zinc-200 p-4 print:hidden dark:border-zinc-800">
          <h2 className="font-medium">{t("add")}</h2>
          <ScheduleItemForm events={eventOptions} />
        </section>
      )}
    </div>
  );
}
