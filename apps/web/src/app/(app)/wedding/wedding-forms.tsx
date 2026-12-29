"use client";
import { useTranslations } from "next-intl";
import { RefusalLink, Result } from "@/components/action-result";
import type { ActionState } from "@/lib/action";
import { useActionForm } from "@/lib/use-action-form";
import {
  createWeddingAction,
  deleteEventAction,
  publishAction,
  saveEventAction,
  saveSettingsAction,
  setTemplateAction,
  unpublishAction,
} from "./actions";

const input = "rounded border p-2";
const button = "rounded border px-3 py-2 text-sm disabled:opacity-50";

function errorsOf(state: ActionState): Record<string, string> {
  return state && !state.ok ? (state.fieldErrors ?? {}) : {};
}

function FieldError({ errors, name }: { errors: Record<string, string>; name: string }) {
  return errors[name] ? (
    <span role="alert" className="text-xs text-destructive">
      {errors[name]}
    </span>
  ) : null;
}

export function SetupForm() {
  const t = useTranslations("wedding");
  const [state, formProps, pending] = useActionForm(createWeddingAction);
  const fe = errorsOf(state);
  return (
    <form {...formProps} className="flex max-w-xl flex-col gap-3">
      <label className="flex flex-col gap-1 text-sm">
        {t("setup.market")}
        <select name="market" defaultValue="vn" className={input}>
          <option value="vn">{t("markets.vn")}</option>
          <option value="jp">{t("markets.jp")}</option>
        </select>
        <FieldError errors={fe} name="market" />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        {t("setup.title")}
        <input name="title" required maxLength={200} className={input} />
        <span className="text-xs text-zinc-500">{t("setup.titleHint")}</span>
        <FieldError errors={fe} name="title" />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        {t("setup.slug")}
        <input name="slug" required minLength={3} maxLength={60} pattern="[a-z0-9\-]{3,60}" className={input} />
        <span className="text-xs text-zinc-500">{t("setup.slugHint")}</span>
        <FieldError errors={fe} name="slug" />
      </label>
      <div>
        <button disabled={pending} className={button}>
          {pending ? t("saving") : t("setup.submit")}
        </button>
      </div>
      <Result state={state} />
    </form>
  );
}

export type SettingsValues = {
  title: string;
  defaultLocale: string;
  rsvpDeadline: string;
  rsvpAskAddress: boolean;
  noindex: boolean;
};

export function SettingsForm({ values }: { values: SettingsValues }) {
  const t = useTranslations("wedding");
  const tc = useTranslations("common");
  const [state, formProps, pending] = useActionForm(saveSettingsAction);
  const fe = errorsOf(state);
  return (
    <form {...formProps} className="flex max-w-xl flex-col gap-3">
      <label className="flex flex-col gap-1 text-sm">
        {t("settings.title")}
        <input name="title" required maxLength={200} defaultValue={values.title} className={input} />
        <FieldError errors={fe} name="title" />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        {t("settings.defaultLocale")}
        <select name="defaultLocale" defaultValue={values.defaultLocale} className={input}>
          <option value="vi">{tc("languageVi")}</option>
          <option value="ja">{tc("languageJa")}</option>
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        {t("settings.rsvpDeadline")}
        <input type="date" name="rsvpDeadline" defaultValue={values.rsvpDeadline} className={input} />
        <FieldError errors={fe} name="rsvpDeadline" />
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="rsvpAskAddress" defaultChecked={values.rsvpAskAddress} />
        {t("settings.rsvpAskAddress")}
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="noindex" defaultChecked={values.noindex} />
        {t("settings.noindex")}
      </label>
      <div>
        <button disabled={pending} className={button}>
          {pending ? t("saving") : tc("save")}
        </button>
      </div>
      <Result state={state} />
    </form>
  );
}

export function PublishForms({ live }: { live: boolean }) {
  const t = useTranslations("wedding");
  const [pubState, pubProps, publishing] = useActionForm(publishAction);
  const [unpubState, unpubProps, unpublishing] = useActionForm(unpublishAction, { confirm: t("publish.confirmUnpublish") });
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <form {...pubProps}>
          <button disabled={publishing} className={button}>
            {live ? t("publish.republish") : t("publish.publish")}
          </button>
        </form>
        {live && (
          <form {...unpubProps}>
            <button disabled={unpublishing} className={`${button} border-destructive text-destructive`}>
              {t("publish.unpublish")}
            </button>
          </form>
        )}
      </div>
      <Result state={pubState} />
      <RefusalLink state={pubState} />
      <Result state={unpubState} />
    </div>
  );
}

export type EventValues = {
  id: string;
  kind: string;
  title: string;
  startsAt: string;
  doorsAt: string;
  venueName: string;
  address: string;
  mapUrl: string;
  notes: string;
  sort: number;
  rsvpEnabled: boolean;
  familyOnly: boolean;
};

export function EventForm({ kinds, event }: { kinds: readonly string[]; event?: EventValues }) {
  const t = useTranslations("wedding");
  const tc = useTranslations("common");
  const [state, formProps, pending] = useActionForm(saveEventAction);
  const fe = errorsOf(state);
  const text = (name: keyof EventValues, label: string, opts: { required?: boolean; max?: number; hint?: string } = {}) => (
    <label className="flex flex-col gap-1 text-sm">
      {label}
      <input
        name={name}
        required={opts.required}
        maxLength={opts.max}
        defaultValue={event ? String(event[name]) : ""}
        className={input}
      />
      {opts.hint && <span className="text-xs text-zinc-500">{opts.hint}</span>}
      <FieldError errors={fe} name={name} />
    </label>
  );
  return (
    <form {...formProps} className="grid gap-3 sm:grid-cols-2">
      {event && <input type="hidden" name="id" value={event.id} />}
      <label className="flex flex-col gap-1 text-sm">
        {t("events.kind")}
        <select name="kind" defaultValue={event?.kind ?? kinds[0]} className={input}>
          {kinds.map((k) => (
            <option key={k} value={k}>
              {t(`kinds.${k}` as "kinds.other")}
            </option>
          ))}
        </select>
        <FieldError errors={fe} name="kind" />
      </label>
      {text("title", t("events.eventTitle"), { max: 200, hint: t("events.eventTitleHint") })}
      <label className="flex flex-col gap-1 text-sm">
        {t("events.startsAt")}
        <input type="datetime-local" name="startsAt" required defaultValue={event?.startsAt ?? ""} className={input} />
        <FieldError errors={fe} name="startsAt" />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        {t("events.doorsAt")}
        <input type="datetime-local" name="doorsAt" defaultValue={event?.doorsAt ?? ""} className={input} />
        <FieldError errors={fe} name="doorsAt" />
      </label>
      {text("venueName", t("events.venueName"), { max: 200 })}
      {text("address", t("events.address"), { max: 500 })}
      {text("mapUrl", t("events.mapUrl"), { max: 2000 })}
      {text("sort", t("events.sort"))}
      <label className="flex flex-col gap-1 text-sm sm:col-span-2">
        {t("events.notes")}
        <textarea name="notes" rows={2} maxLength={2000} defaultValue={event?.notes ?? ""} className={input} />
        <FieldError errors={fe} name="notes" />
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="rsvpEnabled" defaultChecked={event?.rsvpEnabled ?? true} />
        {t("events.rsvpEnabled")}
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="familyOnly" defaultChecked={event?.familyOnly ?? false} />
        {t("events.familyOnly")}
      </label>
      <div className="sm:col-span-2">
        <button disabled={pending} className={button}>
          {pending ? t("saving") : event ? tc("save") : t("events.add")}
        </button>
      </div>
      <div className="sm:col-span-2">
        <Result state={state} />
      </div>
    </form>
  );
}

export function DeleteEventForm({ id }: { id: string }) {
  const t = useTranslations("wedding");
  const [state, formProps, pending] = useActionForm(deleteEventAction, { confirm: t("events.confirmDelete") });
  return (
    <form {...formProps} className="flex flex-col gap-1">
      <input type="hidden" name="id" value={id} />
      <div>
        <button disabled={pending} className={`${button} border-destructive text-destructive`}>
          {t("events.delete")}
        </button>
      </div>
      <Result state={state} />
    </form>
  );
}

export function ChooseTemplateForm({ templateId }: { templateId: string }) {
  const t = useTranslations("wedding");
  const [state, formProps, pending] = useActionForm(setTemplateAction);
  return (
    <form {...formProps} className="flex flex-col gap-1">
      <input type="hidden" name="templateId" value={templateId} />
      <div>
        <button disabled={pending} className={button}>
          {pending ? t("saving") : t("template.choose")}
        </button>
      </div>
      <Result state={state} />
      <RefusalLink state={state} />
    </form>
  );
}
