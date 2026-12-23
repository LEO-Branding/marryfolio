import Link from "next/link";
import { mailTemplates } from "@app/app-config";
import { pickLocale } from "@app/shared/locale";
import { localize } from "@app/core";
import { getTranslations } from "next-intl/server";
import { Forbidden } from "@/components/forbidden";
import { appLocale } from "@/lib/app-locale";
import { getContext } from "@/lib/context";
import { db } from "@/lib/server";
import { LocaleTabs } from "./locale-tabs";

export default async function MailTemplatesPage({
  searchParams,
}: {
  searchParams: Promise<{ locale?: string }>;
}) {
  const ctx = await getContext();
  if (!ctx.policy.can(ctx.role, "mailTemplates.manage")) return <Forbidden />;
  const locale = pickLocale([(await searchParams).locale], "vi");
  const uiLocale = await appLocale();
  const t = await getTranslations({ locale: uiLocale, namespace: "settings" });
  const rows = await Promise.all(
    mailTemplates.list().map(async (def) => ({
      def,
      overridden: (await mailTemplates.effective(db, ctx.tenantId, def.key, locale)).overridden,
    })),
  );

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <h1 className="text-xl font-semibold">{t("mailTemplates.title")}</h1>
      <LocaleTabs basePath="/settings/mail-templates" active={locale} />
      <ul className="flex flex-col gap-3">
        {rows.map(({ def, overridden }) => (
          <li key={def.key} className="flex flex-wrap items-center justify-between gap-3 text-sm">
            <div>
              <div className="font-medium">{localize(def.label, uiLocale)}</div>
              <div className="text-zinc-500">
                {def.scope === "tenant"
                  ? overridden
                    ? t("mailTemplates.customized")
                    : t("mailTemplates.defaultInUse")
                  : t("mailTemplates.systemTemplate")}
              </div>
            </div>
            {def.scope === "tenant" && (
              <Link
                href={`/settings/mail-templates/${encodeURIComponent(def.key)}?locale=${locale}`}
                className="rounded border px-3 py-1"
              >
                {t("mailTemplates.edit")}
              </Link>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
