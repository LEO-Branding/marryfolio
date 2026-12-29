import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { hasFeature } from "@app/core";
import { GIFTS_RECORDS, GIFTS_WRITE } from "@app/module-wedding/gifts";
import { todayIn } from "@app/shared/dates";
import { Forbidden } from "@/components/forbidden";
import { PageHeader } from "@/components/patterns/page-header";
import { Button } from "@/components/ui/button";
import { PlanNotice } from "@/components/plan-notice";
import { appLocale } from "@/lib/app-locale";
import { getContext } from "@/lib/context";
import { loadGiftFormContext } from "../form-options";
import { GiftForm } from "../gift-forms";

export default async function NewGiftPage() {
  const ctx = await getContext();
  if (!ctx.policy.can(ctx.role, GIFTS_WRITE)) return <Forbidden />;
  if (!(await hasFeature(ctx, GIFTS_RECORDS))) return <PlanNotice ctx={ctx} />;
  const locale = await appLocale();
  const t = await getTranslations({ locale, namespace: "gifts" });
  const tg = await getTranslations({ locale, namespace: "guests" });
  const { options, currency } = await loadGiftFormContext(ctx);
  return (
    <div className="flex flex-col gap-4">
      <Button asChild variant="ghost" size="sm" className="self-start">
        <Link href="/gifts">{t("back")}</Link>
      </Button>
      <PageHeader title={t("form.newHeading")} />
      {currency ? (
        <GiftForm
          gift={{
            id: "",
            guestId: "",
            amount: "",
            currency,
            method: "cash",
            receivedOn: todayIn(ctx.timezone, new Date()),
            side: "",
            payerName: "",
            note: "",
          }}
          options={options}
        />
      ) : (
        <p className="text-sm text-muted-foreground">{tg("needWedding")}</p>
      )}
    </div>
  );
}
