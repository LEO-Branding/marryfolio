import { getTranslations } from "next-intl/server";
import { asPlatformActor } from "@app/core";
import { requirePlatformAdmin } from "@/lib/admin-guard";
import { requestLocale } from "@/lib/app-locale";
import { db } from "@/lib/server";
import { TIMEZONES } from "@/lib/timezones";
import { CreateTenantForm } from "../../platform-forms";

export const dynamic = "force-dynamic";

export default async function NewTenantPage() {
  const { userId } = await requirePlatformAdmin();
  await asPlatformActor(db, userId);
  const locale = await requestLocale();
  const t = await getTranslations({ locale, namespace: "platform" });
  const defaultTimezone = locale === "ja" ? "Asia/Tokyo" : "Asia/Ho_Chi_Minh";
  return (
    <div className="flex flex-col gap-4">
      <h2 className="text-lg font-semibold">{t("tenantsNew.title")}</h2>
      <CreateTenantForm timezones={TIMEZONES} defaultTimezone={defaultTimezone} />
    </div>
  );
}
