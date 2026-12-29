import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { hasFeature, NotFoundError } from "@app/core";
import { qrSvgMarkup } from "@app/invitation-templates";
import { getGuest, GIFTS_GUEST_QR, type GuestSide } from "@app/module-wedding";
import { GUESTS_PRINT } from "@app/module-wedding/print";
import { CopyLink } from "@/components/copy-link";
import { PageHeader } from "@/components/patterns/page-header";
import { PlanNotice } from "@/components/plan-notice";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Forbidden } from "@/components/forbidden";
import { appLocale } from "@/lib/app-locale";
import { getContext } from "@/lib/context";
import { guestGiftAccount } from "@/lib/gift-account";
import { giftQrPayload } from "@/lib/gift-qr";
import { guestLink } from "@/lib/guest-link";
import { env } from "@/lib/server";
import { loadFormContext } from "../form-context";
import { GuestForm, RevokeForm, RotateForm } from "../guest-forms";

export default async function GuestPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await getContext();
  if (!ctx.policy.can(ctx.role, "guests.read")) return <Forbidden />;
  const canWrite = ctx.policy.can(ctx.role, "guests.write");
  const { id } = await params;
  const guest = await getGuest(ctx, id).catch((err: unknown) => {
    if (err instanceof NotFoundError) notFound();
    throw err;
  });
  const locale = await appLocale();
  const t = await getTranslations({ locale, namespace: "guests" });
  const tp = await getTranslations({ locale, namespace: "print" });
  const { wedding, events, sides, defaultLocale } = await loadFormContext(ctx);
  const live = guest.revokedAt === null;
  const content = wedding?.publishedContent ?? wedding?.content ?? null;
  const side = guest.side as GuestSide;
  const payload = giftQrPayload({ content, guest: { inviteCode: guest.inviteCode, side } });
  // Asked only where a QR would show; a failed lookup is an error here, not a refusal.
  const allowed = payload !== null && (await hasFeature(ctx, GIFTS_GUEST_QR));
  const qr = payload === null ? null : qrSvgMarkup(payload);
  const account = guestGiftAccount(content, side);

  return (
    <div className="flex flex-col gap-4">
      <Link href="/guests" className="text-sm text-muted-foreground hover:underline">
        {t("back")}
      </Link>
      <PageHeader title={t("form.editHeading")} />
      <Card className="max-w-3xl">
        <CardContent>
          <GuestForm
            guest={{
              id: guest.id,
              displayName: guest.displayName,
              furigana: guest.furigana ?? "",
              honorific: guest.honorific,
              greetingOverride: guest.greetingOverride ?? "",
              side: guest.side,
              groupLabel: guest.groupLabel ?? "",
              partyCap: guest.partyCap,
              locale: guest.locale ?? "",
              eventIds: guest.eventIds,
            }}
            events={events}
            sides={sides}
            defaultLocale={defaultLocale}
            market={wedding?.market ?? null}
            readOnly={!canWrite}
          />
        </CardContent>
      </Card>
      <Card className="max-w-3xl">
        <CardHeader>
          <h2 className="font-display text-lg font-semibold">{t("giftCard.title")}</h2>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {guest.inviteCode === null ? (
            <p className="text-sm text-muted-foreground">{t("giftCard.noCode")}</p>
          ) : (
            <>
              <p className="text-xs text-muted-foreground">{t("giftCard.code")}</p>
              <p className="font-mono text-3xl tracking-widest">{guest.inviteCode}</p>
              {qr !== null ? (
                <div className="flex flex-wrap items-start gap-4">
                  {allowed ? (
                    // QR modules need dark-on-white to scan in any theme, hence the fixed bg-white. Safe: qrSvgMarkup emits only path data built from the QR matrix; neither the payload text nor any user HTML is in it.
                    <div
                      role="img"
                      aria-label={t("giftCard.qrAlt")}
                      className="size-48 bg-white text-black"
                      dangerouslySetInnerHTML={{ __html: qr }}
                    />
                  ) : (
                    <PlanNotice ctx={ctx} />
                  )}
                  <dl className="flex flex-col gap-1 text-sm">
                    <dt className="text-xs text-muted-foreground">{t("giftCard.note")}</dt>
                    <dd className="font-mono">{`MUNGCUOI ${guest.inviteCode}`}</dd>
                    {account !== null && (
                      <>
                        <dt className="mt-2 text-xs text-muted-foreground">{t("giftCard.account")}</dt>
                        <dd>{account.bank}</dd>
                        <dd className="font-mono">{account.number}</dd>
                        <dd>{account.name}</dd>
                      </>
                    )}
                  </dl>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">{t("giftCard.noQr")}</p>
              )}
            </>
          )}
        </CardContent>
      </Card>
      {canWrite && guest.token !== undefined ? (
        <Card className="max-w-3xl">
          <CardHeader>
            <h2 className="font-display text-lg font-semibold">{t("columns.link")}</h2>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {live ? (
              <>
                <CopyLink link={guestLink(env.BETTER_AUTH_URL, guest.token)} />
                <div className="flex flex-wrap gap-2">
                  <RotateForm id={guest.id} />
                  <RevokeForm id={guest.id} />
                  {ctx.policy.can(ctx.role, GUESTS_PRINT) && (
                    <Button asChild variant="outline" size="sm">
                      <Link href={`/guests/print?guest=${guest.id}`}>{tp("printOne")}</Link>
                    </Button>
                  )}
                </div>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">{t("revokedNote")}</p>
            )}
          </CardContent>
        </Card>
      ) : (
        <p className="text-sm text-muted-foreground">{t("noLinkAccess")}</p>
      )}
    </div>
  );
}
