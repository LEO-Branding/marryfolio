import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { asPlatformActor, listTenants } from "@app/core";
import { inviteLocaleForTimezone } from "@/lib/forms/platform";
import { requirePlatformAdmin } from "@/lib/admin-guard";
import { requestLocale } from "@/lib/app-locale";
import { db } from "@/lib/server";
import { ReinviteTenantForm, RenameTenantForm } from "../platform-forms";

export const dynamic = "force-dynamic";

export default async function PlatformTenantsPage() {
  const { userId } = await requirePlatformAdmin();
  const locale = await requestLocale();
  const t = await getTranslations({ locale, namespace: "platform" });
  const dateFmt = new Intl.DateTimeFormat(locale === "ja" ? "ja-JP" : "vi-VN", { dateStyle: "short" });
  const actor = await asPlatformActor(db, userId);
  const tenants = await listTenants(actor);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">{t("tenants.title", { count: tenants.length })}</h2>
        <Link href="/platform/tenants/new" className="rounded border px-3 py-2 text-sm">
          {t("tenants.create")}
        </Link>
      </div>
      <ul className="flex flex-col gap-3">
        {tenants.map((tn) => (
          <li key={tn.id} className="flex flex-wrap items-center justify-between gap-3 text-sm">
            <div>
              <div className="font-medium">{tn.name}</div>
              <div className="text-zinc-500">
                {tn.slug} · {tn.timezone} · {t("tenants.members", { count: tn.memberCount })} ·{" "}
                {t("tenants.created")} {dateFmt.format(tn.createdAt)}
              </div>
            </div>
            <div className="flex min-w-0 max-w-full flex-col gap-2">
              <RenameTenantForm tenantId={tn.id} name={tn.name} />
              {tn.memberCount === 0 && <ReinviteTenantForm tenantId={tn.id} defaultLocale={inviteLocaleForTimezone(tn.timezone)} />}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
