"use client";
import { useTranslations } from "next-intl";
import { saveModuleSettingsAction } from "@/app/(app)/settings/actions";
import { Result } from "@/components/action-result";
import { useActionForm } from "@/lib/use-action-form";

export function CoreSettingsForm({ values }: { values: Record<string, unknown> }) {
  const t = useTranslations("settings");
  const [state, formProps, pending] = useActionForm(saveModuleSettingsAction);
  const fe = state && !state.ok ? (state.fieldErrors ?? {}) : {};
  const err = (k: string) =>
    fe[k] ? (
      <span role="alert" className="text-xs text-destructive">
        {fe[k]}
      </span>
    ) : null;
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">{t("mailSettings.title")}</h2>
      <form {...formProps} className="flex max-w-md flex-col gap-3">
        <input type="hidden" name="module" value="core" />
        <label className="flex flex-col gap-1 text-sm">
          {t("mailSettings.fromName")}
          <input
            name="mailFromName"
            defaultValue={String(values.mailFromName ?? "")}
            maxLength={100}
            className="rounded border p-2"
          />
          {err("mailFromName")}
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {t("mailSettings.replyTo")}
          <input
            name="mailReplyTo"
            type="email"
            defaultValue={String(values.mailReplyTo ?? "")}
            className="rounded border p-2"
          />
          {err("mailReplyTo")}
        </label>
        <div>
          <button disabled={pending} className="rounded border px-3 py-2 text-sm disabled:opacity-50">
            {pending ? t("saving") : t("save")}
          </button>
        </div>
        <Result state={state} />
      </form>
    </section>
  );
}
