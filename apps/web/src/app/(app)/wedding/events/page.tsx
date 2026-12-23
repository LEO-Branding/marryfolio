import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { EVENT_KINDS, getWedding, listEvents, type Market } from "@app/module-wedding";
import { Forbidden } from "@/components/forbidden";
import { appLocale } from "@/lib/app-locale";
import { getContext } from "@/lib/context";
import { formatDateTimeIn } from "@/lib/format";
import { toZonedInput } from "@/lib/zoned-time";
import { DeleteEventForm, EventForm } from "../wedding-forms";

export default async function WeddingEventsPage() {
  const ctx = await getContext();
  if (!ctx.policy.can(ctx.role, "wedding.read")) return <Forbidden />;
  const wedding = await getWedding(ctx);
  if (!wedding) redirect("/wedding/setup");
  const t = await getTranslations({ locale: await appLocale(), namespace: "wedding" });
  const events = await listEvents(ctx);
  const canWrite = ctx.policy.can(ctx.role, "wedding.write");
  const kinds = EVENT_KINDS[wedding.market as Market];
  const kindLabel = (k: string) => t(`kinds.${k}` as "kinds.other");

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link href="/wedding" className="text-sm text-zinc-500 hover:underline">
        {t("back")}
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold">{t("events.heading")}</h1>
        <p className="text-sm text-zinc-500">{t("events.intro", { tz: ctx.timezone })}</p>
      </div>
      {events.length === 0 && <p className="text-sm text-zinc-500">{t("events.empty")}</p>}
      {events.map((e) => (
        <section key={e.id} className="flex flex-col gap-3 rounded border border-zinc-200 p-4 dark:border-zinc-800">
          <h2 className="font-medium">
            {e.title.trim() || kindLabel(e.kind)}{" "}
            <span className="text-sm font-normal text-zinc-500">{formatDateTimeIn(e.startsAt, ctx.timezone)}</span>
          </h2>
          {canWrite ? (
            <>
              <EventForm
                kinds={kinds}
                event={{
                  id: e.id,
                  kind: e.kind,
                  title: e.title,
                  startsAt: toZonedInput(e.startsAt, ctx.timezone),
                  doorsAt: e.doorsAt ? toZonedInput(e.doorsAt, ctx.timezone) : "",
                  venueName: e.venueName,
                  address: e.address,
                  mapUrl: e.mapUrl ?? "",
                  notes: e.notes ?? "",
                  sort: e.sort,
                  rsvpEnabled: e.rsvpEnabled,
                  familyOnly: e.familyOnly,
                }}
              />
              <DeleteEventForm id={e.id} />
            </>
          ) : (
            <p className="text-sm">
              {kindLabel(e.kind)} · {e.venueName} · {e.address}
            </p>
          )}
        </section>
      ))}
      {canWrite && (
        <section className="flex flex-col gap-3 rounded border border-zinc-200 p-4 dark:border-zinc-800">
          <h2 className="font-medium">{t("events.add")}</h2>
          <EventForm kinds={kinds} />
        </section>
      )}
    </div>
  );
}
