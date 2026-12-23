"use client";
import { useTranslations } from "next-intl";
import type { Locale } from "@app/shared/locale";
import { Result } from "@/components/action-result";
import { useActionForm } from "@/lib/use-action-form";
import { resetTemplateAction, saveTemplateAction } from "./actions";

const field = "w-full rounded border p-2 text-sm";

export function TemplateForm({
  templateKey,
  locale,
  subject,
  body,
  overridden,
}: {
  templateKey: string;
  locale: Locale;
  subject: string;
  body: string;
  overridden: boolean;
}) {
  const t = useTranslations("settings");
  const [state, formProps, pending] = useActionForm(saveTemplateAction);
  const [resetState, resetProps, resetPending] = useActionForm(resetTemplateAction, {
    confirm: t("mailTemplates.resetConfirm"),
  });
  const fe = state && !state.ok ? (state.fieldErrors ?? {}) : {};
  return (
    <div className="flex flex-col gap-3">
      <form {...formProps} className="flex flex-col gap-3">
        <input type="hidden" name="key" value={templateKey} />
        <input type="hidden" name="locale" value={locale} />
        <label className="flex flex-col gap-1 text-sm">
          {t("mailTemplates.subject")}
          <input name="subject" defaultValue={subject} required className={field} />
          {fe.subject && (
            <span role="alert" className="text-xs text-destructive">
              {fe.subject}
            </span>
          )}
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {t("mailTemplates.body")}
          <textarea name="body" defaultValue={body} required rows={12} className={`${field} font-mono`} />
          {fe.body && (
            <span role="alert" className="text-xs text-destructive">
              {fe.body}
            </span>
          )}
        </label>
        <div className="flex items-center gap-3">
          <button disabled={pending} className="rounded border px-3 py-2 text-sm disabled:opacity-50">
            {pending ? t("saving") : t("save")}
          </button>
          <Result state={state} />
        </div>
      </form>
      {overridden && (
        <form {...resetProps} className="flex items-center gap-3">
          <input type="hidden" name="key" value={templateKey} />
          <input type="hidden" name="locale" value={locale} />
          <button disabled={resetPending} className="rounded border px-3 py-2 text-sm disabled:opacity-50">
            {t("mailTemplates.reset")}
          </button>
          <Result state={resetState} />
        </form>
      )}
    </div>
  );
}
