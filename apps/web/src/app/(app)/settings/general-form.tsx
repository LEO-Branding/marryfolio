"use client";
import { useTranslations } from "next-intl";
import { useActionForm } from "@/lib/use-action-form";
import { saveGeneralAction } from "./actions";
import { Result } from "@/components/action-result";

export function GeneralForm({
  name,
  timezone,
  timezones,
}: {
  name: string;
  timezone: string;
  timezones: string[];
}) {
  const t = useTranslations("settings");
  const [state, formProps, pending] = useActionForm(saveGeneralAction);
  const fe = state && !state.ok ? (state.fieldErrors ?? {}) : {};
  const err = (k: string) =>
    fe[k] ? (
      <span role="alert" className="text-xs text-destructive">
        {fe[k]}
      </span>
    ) : null;
  return (
    <form {...formProps} className="flex max-w-md flex-col gap-3">
      <label className="flex flex-col gap-1 text-sm">
        {t("general.name")}
        <input name="name" required defaultValue={name} maxLength={200} className="rounded border p-2" />
        {err("name")}
      </label>
      <label className="flex flex-col gap-1 text-sm">
        {t("general.timezone")}
        <select name="timezone" defaultValue={timezone} className="rounded border p-2">
          {timezones.map((z) => (
            <option key={z} value={z}>
              {z}
            </option>
          ))}
        </select>
        {err("timezone")}
      </label>
      <div>
        <button disabled={pending} className="rounded border px-3 py-2 text-sm disabled:opacity-50">
          {pending ? t("saving") : t("save")}
        </button>
      </div>
      <Result state={state} />
    </form>
  );
}
