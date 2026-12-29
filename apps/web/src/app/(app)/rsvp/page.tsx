import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { eventLabel, listEvents, listGuests, rsvpAnsweredEvents, rsvpSummary } from "@app/module-wedding";
import { Forbidden } from "@/components/forbidden";
import { appLocale } from "@/lib/app-locale";
import { getContext } from "@/lib/context";
import { xlsxLink } from "@/lib/export-links";
import { buildRsvpDashboard, type PendingGuest } from "@/lib/rsvp-dashboard";

const linkButton = "rounded border px-3 py-2 text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800";

export default async function RsvpPage() {
  const ctx = await getContext();
  if (!ctx.policy.can(ctx.role, "rsvp.read")) return <Forbidden />;
  const locale = await appLocale();
  const t = await getTranslations({ locale, namespace: "rsvp" });
  const tc = await getTranslations({ locale, namespace: "common" });
  const xlsx = await xlsxLink(ctx, "rsvp.all");
  // The pending list names guests, so it needs the guest list too.
  const withGuests = ctx.policy.can(ctx.role, "guests.read");

  const [events, summary, guests, answered] = await Promise.all([
    listEvents(ctx),
    rsvpSummary(ctx),
    withGuests ? listGuests(ctx) : Promise.resolve([]),
    withGuests ? rsvpAnsweredEvents(ctx) : Promise.resolve(new Map<string, string[]>()),
  ]);
  const { cards, pending } = buildRsvpDashboard(
    events,
    summary,
    guests.map((g) => ({
      id: g.id,
      displayName: g.displayName,
      revokedAt: g.revokedAt,
      eventIds: g.eventIds,
      answeredEventIds: answered.get(g.id) ?? [],
    })),
    (e) => eventLabel(e, locale),
  );
  const titleOf = new Map(cards.map((c) => [c.eventId, c.title]));
  const eventNames = (p: PendingGuest) => p.eventIds.map((id) => titleOf.get(id) ?? "").join(", ");

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">{t("title")}</h1>
        <div className="flex flex-wrap gap-2">
          {/* Plain anchors: the export is a file download, not an app page. */}
          <a href="/api/exports/rsvp.all?format=csv" className={linkButton}>
            {t("exportCsv")}
          </a>
          {xlsx &&
            (xlsx.pro ? (
              <Link href={xlsx.href} className={linkButton}>
                {tc("excelPro")}
              </Link>
            ) : (
              <a href={xlsx.href} className={linkButton}>
                {t("exportXlsx")}
              </a>
            ))}
        </div>
      </div>

      {cards.length === 0 ? (
        <p className="text-sm text-zinc-500">{t("noEvents")}</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {cards.map((c) => (
            <section key={c.eventId} className="flex flex-col gap-2 rounded border border-zinc-200 p-4 dark:border-zinc-800">
              <h2 className="font-medium">{c.title}</h2>
              <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
                <dt className="text-zinc-500">{t("cards.attending")}</dt>
                <dd>{c.attending}</dd>
                <dt className="text-zinc-500">{t("cards.declined")}</dt>
                <dd>{c.declined}</dd>
                <dt className="text-zinc-500">{t("cards.pending")}</dt>
                <dd>{c.pending}</dd>
                <dt className="text-zinc-500">{t("cards.headcount")}</dt>
                <dd className="font-semibold">{c.headcount}</dd>
              </dl>
            </section>
          ))}
        </div>
      )}

      {withGuests && (
        <section className="flex flex-col gap-2">
          <h2 className="font-medium">{t("pendingHeading")}</h2>
          <p className="text-xs text-zinc-500">{t("pendingNote")}</p>
          {pending.length === 0 ? (
            <p className="text-sm text-zinc-500">{t("pendingEmpty")}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs text-zinc-500">
                  <tr>
                    <th className="p-2">{t("columns.guest")}</th>
                    <th className="p-2">{t("columns.events")}</th>
                  </tr>
                </thead>
                <tbody>
                  {pending.map((p) => (
                    <tr key={p.guestId} className="border-t border-zinc-200 dark:border-zinc-800">
                      <td className="p-2">
                        <Link href={`/guests/${p.guestId}`} className="underline">
                          {p.name}
                        </Link>
                      </td>
                      <td className="p-2">{eventNames(p)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
