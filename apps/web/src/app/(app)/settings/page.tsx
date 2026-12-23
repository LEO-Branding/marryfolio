import { modules } from "@app/app-config";
import { getSettings, getTenant } from "@app/core";
import { getTranslations } from "next-intl/server";
import { Forbidden } from "@/components/forbidden";
import { appLocale } from "@/lib/app-locale";
import { getContext } from "@/lib/context";
import { TIMEZONES } from "@/lib/timezones";
import { MODULE_SETTINGS_FORMS } from "@/modules/registry";
import { GeneralForm } from "./general-form";

export default async function SettingsPage() {
  const ctx = await getContext();
  if (!ctx.policy.can(ctx.role, "settings.manage")) return <Forbidden />;
  const t = await getTranslations({ locale: await appLocale(), namespace: "settings" });
  const tenant = await getTenant(ctx);
  const withSettings = modules.filter((m) => m.settings);
  const forms = await Promise.all(
    withSettings.map(async (m) => ({
      id: m.id,
      Form: MODULE_SETTINGS_FORMS[m.id],
      values: await getSettings<Record<string, unknown>>(ctx, m),
    })),
  );
  // A stored zone missing from the list (legacy value) is kept as an option so saving does not change it.
  const timezones = TIMEZONES.includes(tenant.timezone) ? TIMEZONES : [tenant.timezone, ...TIMEZONES];

  return (
    <div className="flex max-w-4xl flex-col gap-8">
      <h1 className="text-xl font-semibold">{t("title")}</h1>
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{t("general.title")}</h2>
        <GeneralForm name={tenant.name} timezone={tenant.timezone} timezones={timezones} />
      </section>
      {forms.map(({ id, Form, values }) => (Form ? <Form key={id} values={values} /> : null))}
    </div>
  );
}
