"use client";
import { useTranslations } from "next-intl";
import { Result } from "@/components/action-result";
import type { ActionState } from "@/lib/action";
import { useActionForm } from "@/lib/use-action-form";
import { applyPresetAction, deleteScheduleItemAction, saveScheduleItemAction } from "./actions";

const input = "w-full min-w-0 rounded border p-2";
const button = "rounded border px-3 py-2 text-sm disabled:opacity-50";

export type EventOption = { id: string; label: string };

export type ScheduleItemValues = {
  id: string;
  eventId: string;
  startsAt: string;
  endsAt: string;
  title: string;
  place: string;
  owners: string;
  side: string;
  auspiciousNote: string;
  notes: string;
};

const errorsOf = (state: ActionState): Record<string, string> => (state && !state.ok ? (state.fieldErrors ?? {}) : {});

function FieldError({ errors, name }: { errors: Record<string, string>; name: string }) {
  return errors[name] ? (
    <span role="alert" className="text-xs text-destructive">
      {errors[name]}
    </span>
  ) : null;
}

export function ScheduleItemForm({ events, item }: { events: EventOption[]; item?: ScheduleItemValues }) {
  const t = useTranslations("schedule");
  const [state, formProps, pending] = useActionForm(saveScheduleItemAction);
  const fe = errorsOf(state);
  return (
    <form {...formProps} className="flex max-w-xl flex-col gap-3 print:hidden">
      {item && <input type="hidden" name="id" value={item.id} />}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-3">
        <label className="flex min-w-0 flex-col gap-1 text-sm">
          {t("fields.startsAt")}
          <input type="datetime-local" name="startsAt" required defaultValue={item?.startsAt} className={input} />
          <FieldError errors={fe} name="startsAt" />
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-sm">
          {t("fields.endsAt")}
          <input type="datetime-local" name="endsAt" defaultValue={item?.endsAt} className={input} />
          <FieldError errors={fe} name="endsAt" />
        </label>
      </div>
      <label className="flex min-w-0 flex-col gap-1 text-sm">
        {t("fields.eventId")}
        <select name="eventId" defaultValue={item?.eventId ?? ""} className={input}>
          <option value="">{t("noEvent")}</option>
          {events.map((e) => (
            <option key={e.id} value={e.id}>
              {e.label}
            </option>
          ))}
        </select>
        <FieldError errors={fe} name="eventId" />
      </label>
      <label className="flex min-w-0 flex-col gap-1 text-sm">
        {t("fields.title")}
        <input name="title" required maxLength={200} defaultValue={item?.title} className={input} />
        <FieldError errors={fe} name="title" />
      </label>
      <label className="flex min-w-0 flex-col gap-1 text-sm">
        {t("fields.place")}
        <input name="place" maxLength={200} defaultValue={item?.place} className={input} />
        <FieldError errors={fe} name="place" />
      </label>
      <label className="flex min-w-0 flex-col gap-1 text-sm">
        {t("fields.owners")}
        <input name="owners" maxLength={300} defaultValue={item?.owners} className={input} />
        <FieldError errors={fe} name="owners" />
      </label>
      <label className="flex min-w-0 flex-col gap-1 text-sm">
        {t("fields.side")}
        <select name="side" defaultValue={item?.side ?? "both"} className={input}>
          <option value="both">{t("sides.both")}</option>
          <option value="groom">{t("sides.groom")}</option>
          <option value="bride">{t("sides.bride")}</option>
        </select>
        <FieldError errors={fe} name="side" />
      </label>
      <label className="flex min-w-0 flex-col gap-1 text-sm">
        {t("fields.auspiciousNote")}
        <input name="auspiciousNote" maxLength={300} defaultValue={item?.auspiciousNote} className={input} />
        <FieldError errors={fe} name="auspiciousNote" />
      </label>
      <label className="flex min-w-0 flex-col gap-1 text-sm">
        {t("fields.notes")}
        <textarea name="notes" rows={2} maxLength={2000} defaultValue={item?.notes} className={input} />
        <FieldError errors={fe} name="notes" />
      </label>
      <div>
        <button disabled={pending} className={button}>
          {pending ? t("saving") : t("save")}
        </button>
      </div>
      <Result state={state} />
    </form>
  );
}

export function DeleteScheduleItemForm({ id }: { id: string }) {
  const t = useTranslations("schedule");
  const [state, formProps, pending] = useActionForm(deleteScheduleItemAction, { confirm: t("deleteConfirm") });
  return (
    <form {...formProps} className="flex flex-col gap-2 print:hidden">
      <input type="hidden" name="id" value={id} />
      <div>
        <button disabled={pending} className={`${button} border-destructive text-destructive`}>
          {t("delete")}
        </button>
      </div>
      <Result state={state} />
    </form>
  );
}

export function ApplyPresetForm({ eventId }: { eventId: string }) {
  const t = useTranslations("schedule");
  const [state, formProps, pending] = useActionForm(applyPresetAction);
  return (
    <form {...formProps} className="flex flex-col gap-2 print:hidden">
      <input type="hidden" name="eventId" value={eventId} />
      <div>
        <button disabled={pending} className={button}>
          {t("applyPreset")}
        </button>
      </div>
      <Result state={state} />
    </form>
  );
}
