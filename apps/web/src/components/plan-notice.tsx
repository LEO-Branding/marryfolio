import Link from "next/link";
import { appLocale } from "@/lib/app-locale";
import type { WebContext } from "@/lib/context";
import { translatorFor } from "@/lib/i18n";
import { planLink, upgradeHref } from "@/lib/plan";

export async function PlanNotice({ ctx }: { ctx: WebContext }) {
  const t = translatorFor(await appLocale(), "errors");
  const href = planLink(ctx);
  return (
    <div role="note" className="flex flex-col gap-1 rounded-md border p-3 text-sm">
      <p>{t("featureNotInPlan")}</p>
      {href ? (
        <Link href={href} className="font-medium underline">
          {t("upgrade")}
        </Link>
      ) : upgradeHref() ? (
        <p className="text-muted-foreground">{t("askAdminToUpgrade")}</p>
      ) : null}
    </div>
  );
}
