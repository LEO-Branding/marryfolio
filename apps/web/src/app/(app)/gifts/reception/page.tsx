import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { hasFeature, NotFoundError } from "@app/core";
import { eventLabel, getGuest, getWedding, guestRsvpStatuses, listEvents, type GuestView } from "@app/module-wedding";
import { GIFTS_RECORDS, GIFTS_WRITE, guestAttendance, listGiftEntries } from "@app/module-wedding/gifts";
import { todayIn } from "@app/shared/dates";
import { Card, CardContent } from "@/components/ui/card";
import { LabeledBadge } from "@/components/patterns/labeled-badge";
import { PageHeader } from "@/components/patterns/page-header";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Forbidden } from "@/components/forbidden";
import { PlanNotice } from "@/components/plan-notice";
import { appLocale } from "@/lib/app-locale";
import { getContext } from "@/lib/context";
import { formatMoney } from "@/lib/format";
import { deskEvent } from "@/lib/desk-event";
import { CheckInForm, EnvelopeForm, LookupForm } from "./reception-forms";

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function ReceptionPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await getContext();
  if (!ctx.policy.can(ctx.role, GIFTS_WRITE)) return <Forbidden />;
  if (!(await hasFeature(ctx, GIFTS_RECORDS))) return <PlanNotice ctx={ctx} />;
  const locale = await appLocale();
  const t = await getTranslations({ locale, namespace: "gifts" });
  const tg = await getTranslations({ locale, namespace: "guests" });
  const tw = await getTranslations({ locale, namespace: "wedding" });
  const q = await searchParams;

  const [wedding, events] = await Promise.all([getWedding(ctx), listEvents(ctx)]);
  if (!wedding) return <p className="text-sm text-muted-foreground">{t("desk.needWedding")}</p>;
  if (events.length === 0) return <p className="text-sm text-muted-foreground">{t("desk.noEvents")}</p>;

  const now = new Date();
  const today = todayIn(ctx.timezone, now);
  const event = events.find((e) => e.id === first(q.event)) ?? deskEvent(events, ctx.timezone, now)!;
  const eventOptions = events.map((e) => ({ id: e.id, label: eventLabel(e, locale) }));

  let guest: GuestView | null = null;
  let missing = false;
  const guestParam = first(q.guest);
  if (guestParam) {
    try {
      guest = await getGuest(ctx, guestParam);
    } catch (err) {
      if (!(err instanceof NotFoundError)) throw err;
      missing = true;
    }
  }

  let card = null;
  if (guest) {
    const [attendance, entries, statuses] = await Promise.all([
      guestAttendance(ctx, guest.id),
      listGiftEntries(ctx, { guestId: guest.id }),
      ctx.policy.can(ctx.role, "rsvp.read") ? guestRsvpStatuses(ctx) : Promise.resolve(new Map<string, "attending" | "declined">()),
    ]);
    const invited = attendance.has(event.id);
    card = {
      invited,
      attended: attendance.get(event.id) != null,
      rsvp: statuses.get(guest.id) ?? "pending",
      todays: entries.filter((e) => e.receivedOn === today),
    };
  }

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-5">
      <PageHeader
        title={t("desk.title")}
        secondary={
          <Link href="/gifts" className="inline-flex min-h-11 items-center text-sm text-muted-foreground hover:underline">
            {t("back")}
          </Link>
        }
      />

      {/* Keyed by guest so the code box empties and takes focus again for the next arrival. */}
      <LookupForm key={guest?.id ?? "none"} events={eventOptions} eventId={event.id} />
      {missing && (
        <p role="alert" className="text-sm text-destructive">
          {t("desk.notFoundGuest")}
        </p>
      )}

      {guest && card && (
        <Card>
          <CardContent className="flex flex-col gap-4">
            <div className="flex flex-col gap-1">
              <p className="text-xs text-muted-foreground">{eventLabel(event, locale)}</p>
              <h2 className="font-display text-2xl font-semibold text-foreground">{guest.displayName}</h2>
              <p className="font-mono text-sm tracking-widest text-muted-foreground">{guest.inviteCode}</p>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <LabeledBadge variant="secondary" label={t("desk.side")}>
                  {tw(`options.${guest.side as "groom" | "bride" | "both"}`)}
                </LabeledBadge>
                {guest.groupLabel && (
                  <LabeledBadge variant="outline" label={t("desk.group")}>
                    {guest.groupLabel}
                  </LabeledBadge>
                )}
                <StatusBadge kind="rsvp" status={card.rsvp} label={tg(`status.${card.rsvp}`)} />
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                {t("desk.party")}: <span className="text-foreground tabular-nums">{guest.partyCap}</span>
              </p>
            </div>

            {card.invited ? (
              <CheckInForm guestId={guest.id} eventId={event.id} attended={card.attended} />
            ) : (
              <p className="text-sm text-muted-foreground">{t("desk.notInvited")}</p>
            )}

            <div className="flex flex-col gap-2">
              <h3 className="font-medium text-foreground">{t("desk.envelope")}</h3>
              <EnvelopeForm guestId={guest.id} currency={wedding.currency} />
            </div>

            <div className="flex flex-col gap-1 text-sm">
              <h3 className="font-medium text-foreground">{t("desk.todayEnvelopes")}</h3>
              {card.todays.length === 0 ? (
                <p className="text-muted-foreground">{t("desk.noEnvelopes")}</p>
              ) : (
                <ul>
                  {card.todays.map((e) => (
                    <li key={e.id} className="tabular-nums">
                      {formatMoney(e.amount, e.currency)}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <Link
              href={`/gifts/reception?event=${event.id}`}
              className="inline-flex min-h-11 items-center text-sm text-primary underline"
            >
              {t("desk.next")}
            </Link>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
