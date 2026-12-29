import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { hasFeature, NotFoundError } from "@app/core";
import { getGiftEntry, GIFTS_READ, GIFTS_RECORDS, GIFTS_WRITE, type GiftStatus } from "@app/module-wedding/gifts";
import { Forbidden } from "@/components/forbidden";
import { PageHeader } from "@/components/patterns/page-header";
import { PlanNotice } from "@/components/plan-notice";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { appLocale } from "@/lib/app-locale";
import { getContext } from "@/lib/context";
import { loadGiftFormContext } from "../form-options";
import { DeleteGiftForm, GiftForm, ReopenGiftForm } from "../gift-forms";

export default async function GiftPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await getContext();
  if (!ctx.policy.can(ctx.role, GIFTS_READ)) return <Forbidden />;
  const canWrite = ctx.policy.can(ctx.role, GIFTS_WRITE);
  const canRecord = canWrite && (await hasFeature(ctx, GIFTS_RECORDS));
  const { id } = await params;
  const gift = await getGiftEntry(ctx, id).catch((err: unknown) => {
    if (err instanceof NotFoundError) notFound();
    throw err;
  });
  const t = await getTranslations({ locale: await appLocale(), namespace: "gifts" });
  const { options } = await loadGiftFormContext(ctx);
  const imported = gift.source === "import";
  return (
    <div className="flex flex-col gap-4">
      <Button asChild variant="ghost" size="sm" className="self-start">
        <Link href="/gifts">{t("back")}</Link>
      </Button>
      <PageHeader title={t("form.editHeading")} />
      {canWrite && !canRecord && <PlanNotice ctx={ctx} />}
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        {t("filters.status")}:
        <StatusBadge kind="gift" status={gift.status as GiftStatus} label={t(`status.${gift.status}`)} />
      </p>
      {imported && (
        <div className="flex max-w-3xl flex-col items-start text-sm text-muted-foreground">
          {/* Skipping an entry records on it; without the plan only the undo is left. */}
          <p>{t(canWrite && !canRecord ? "importedNoteLocked" : "importedNote")}</p>
          {canWrite && (
            <Link
              href="/gifts/import"
              className="inline-flex min-h-11 items-center font-medium text-primary underline-offset-4 hover:underline"
            >
              {t("import.history")}
            </Link>
          )}
        </div>
      )}
      {canRecord && imported && gift.status !== "needs_review" && <ReopenGiftForm id={gift.id} />}
      <GiftForm
        gift={{
          id: gift.id,
          guestId: gift.guestId ?? "",
          amount: String(gift.amount),
          currency: gift.currency,
          method: gift.method,
          receivedOn: gift.receivedOn ?? "",
          side: gift.side,
          payerName: gift.payerName ?? "",
          note: gift.note ?? "",
        }}
        options={options}
        readOnly={!canRecord}
        planLocked={canWrite && !canRecord}
        amountLocked={imported}
      />
      {canWrite && !imported && <DeleteGiftForm id={gift.id} />}
    </div>
  );
}
