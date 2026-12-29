import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { hasFeature } from "@app/core";
import { GIFTS_RECORDS, GIFTS_WRITE, listReviewQueue, type ReviewItem } from "@app/module-wedding/gifts";
import { Forbidden } from "@/components/forbidden";
import { PageHeader } from "@/components/patterns/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { PlanNotice } from "@/components/plan-notice";
import { appLocale } from "@/lib/app-locale";
import { getContext } from "@/lib/context";
import { formatDate, formatMoney } from "@/lib/format";
import { loadGiftFormContext } from "../form-options";
import { ReviewControls } from "./review-forms";

export default async function ReviewPage() {
  const ctx = await getContext();
  if (!ctx.policy.can(ctx.role, GIFTS_WRITE)) return <Forbidden />;
  if (!(await hasFeature(ctx, GIFTS_RECORDS))) return <PlanNotice ctx={ctx} />;
  const locale = await appLocale();
  const t = await getTranslations({ locale, namespace: "gifts" });
  const [items, { options }] = await Promise.all([listReviewQueue(ctx), loadGiftFormContext(ctx)]);
  const labelOf = new Map(options.guests.map((g) => [g.id, g.label]));

  const reason = (item: ReviewItem) => {
    const m = item.match;
    switch (m.kind) {
      case "none":
        return t("queue.reason.none");
      case "unknown_code":
        return t("queue.reason.unknown_code", { code: m.code });
      case "suggested":
        return t("queue.reason.suggested", { code: m.code });
      case "ambiguous":
        return t("queue.reason.ambiguous", { codes: m.codes.join(", ") });
      case "code":
        return t("queue.reason.code", { code: m.code });
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <Link
        href="/gifts"
        className="inline-flex min-h-11 items-center self-start text-sm text-muted-foreground hover:underline"
      >
        {t("queue.back")}
      </Link>
      <PageHeader title={t("queue.title")} count={items.length} />
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("queue.empty")}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {items.map((item) => (
            <li key={item.id}>
              <Card>
                <CardContent className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="text-lg font-semibold tabular-nums">{formatMoney(item.amount, item.currency)}</p>
                    <p className="text-sm text-muted-foreground">
                      {item.receivedOn ? formatDate(item.receivedOn, ctx.timezone) : "–"}
                    </p>
                  </div>
                  {/* Statement text is untrusted: rendered as plain text only. */}
                  <p className="break-all text-sm">{item.payerName ?? "–"}</p>
                  <p className="text-xs text-muted-foreground">
                    {t("queue.bankNote")}:{" "}
                    <span className="break-all text-foreground">{item.bankNote || t("queue.noNote")}</span>
                  </p>
                  <div>
                    <Badge variant="info" className="h-auto whitespace-normal">
                      {reason(item)}
                    </Badge>
                  </div>
                  <ReviewControls
                    id={item.id}
                    suggestion={
                      item.suggestion
                        ? {
                            guestId: item.suggestion.guestId,
                            label: labelOf.get(item.suggestion.guestId) ?? item.suggestion.guestName,
                            by: item.suggestion.by,
                          }
                        : null
                    }
                    guests={options.guests}
                  />
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
