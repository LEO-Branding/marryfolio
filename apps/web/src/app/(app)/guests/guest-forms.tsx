"use client";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Result } from "@/components/action-result";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import type { ActionState } from "@/lib/action";
import { guestFormFields } from "@/lib/guest-form-fields";
import { useActionForm } from "@/lib/use-action-form";
import { composeGreeting } from "@app/module-wedding/greeting";
import {
  assignInviteCodesAction,
  createGuestAction,
  revokeGuestAction,
  rotateGuestAction,
  updateGuestAction,
} from "./actions";

const HONORIFICS = ["anh", "chị", "ông", "bà", "cô", "chú", "bạn", "gia_dinh"];
const HONORIFICS_JP = ["gokazoku"];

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

export type GuestValues = {
  id: string;
  displayName: string;
  furigana: string;
  honorific: string;
  greetingOverride: string;
  side: string;
  groupLabel: string;
  partyCap: number;
  locale: string;
  eventIds: string[];
};

export type EventOption = { id: string; label: string };

export function GuestForm({
  guest,
  events,
  sides,
  defaultLocale,
  market,
  readOnly = false,
}: {
  guest: GuestValues;
  events: EventOption[];
  sides: { value: string; label: string }[];
  defaultLocale: "vi" | "ja";
  market: string | null;
  readOnly?: boolean;
}) {
  const shown = guestFormFields(market);
  const honorifics = shown.honorificSets.flatMap((s) => (s === "jp" ? HONORIFICS_JP : HONORIFICS));
  const t = useTranslations("guests");
  const tw = useTranslations("wedding");
  const tc = useTranslations("common");
  const editing = guest.id !== "";
  const [state, formProps, pending] = useActionForm(editing ? updateGuestAction : createGuestAction);
  const fe = errorsOf(state);
  const router = useRouter();
  // The preview fields are controlled, which form.reset() does not clear: leave the page instead of resetting.
  useEffect(() => {
    if (!editing && state?.ok) router.push("/guests");
  }, [editing, state, router]);
  const [name, setName] = useState(guest.displayName);
  const [honorific, setHonorific] = useState(guest.honorific);
  const [override, setOverride] = useState(guest.greetingOverride);
  const [locale, setLocale] = useState(guest.locale);
  const previewLocale = locale === "vi" || locale === "ja" ? locale : defaultLocale;

  return (
    <form {...formProps} className="grid max-w-3xl gap-3 sm:grid-cols-2">
      {editing && <input type="hidden" name="id" value={guest.id} />}
      <fieldset disabled={readOnly || pending} className="contents">
        <label className="flex flex-col gap-1 text-sm">
          {t("form.displayName")}
          <Input name="displayName" required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
          <FieldError errors={fe} name="displayName" />
        </label>
        {shown.furigana === "input" ? (
          <label className="flex flex-col gap-1 text-sm">
            {t("form.furigana")}
            <Input name="furigana" maxLength={200} defaultValue={guest.furigana} />
            <FieldError errors={fe} name="furigana" />
          </label>
        ) : (
          <input type="hidden" name="furigana" defaultValue={guest.furigana} />
        )}
        <label className="flex flex-col gap-1 text-sm">
          {t("form.honorific")}
          <Input
            name="honorific"
            list="honorific-options"
            maxLength={50}
            value={honorific}
            onChange={(e) => setHonorific(e.target.value)}
          />
          <datalist id="honorific-options">
            {honorifics.map((h) => (
              <option key={h} value={h} />
            ))}
          </datalist>
          <span className="text-xs text-muted-foreground">{t(`form.${shown.hintKey}`)}</span>
          <FieldError errors={fe} name="honorific" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {t("form.locale")}
          <NativeSelect name="locale" value={locale} onChange={(e) => setLocale(e.target.value)}>
            <option value="">{t("form.localeDefault")}</option>
            <option value="vi">{tc("languageVi")}</option>
            <option value="ja">{tc("languageJa")}</option>
          </NativeSelect>
          <FieldError errors={fe} name="locale" />
        </label>
        <label className="flex flex-col gap-1 text-sm sm:col-span-2">
          {t("form.greetingOverride")}
          <Input
            name="greetingOverride"
            maxLength={500}
            value={override}
            onChange={(e) => setOverride(e.target.value)}
          />
          <span className="text-xs text-muted-foreground">{t("form.greetingOverrideHint")}</span>
          <FieldError errors={fe} name="greetingOverride" />
        </label>
        <p className="rounded-lg bg-muted p-3 text-sm sm:col-span-2" aria-live="polite">
          <span className="block text-xs text-muted-foreground">{t("form.preview")}</span>
          {name.trim() === "" && override.trim() === ""
            ? "…"
            : composeGreeting(previewLocale, honorific, name, override)}
        </p>
        <label className="flex flex-col gap-1 text-sm">
          {t("form.side")}
          <NativeSelect name="side" defaultValue={guest.side}>
            {sides.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </NativeSelect>
          <FieldError errors={fe} name="side" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {t("form.groupLabel")}
          <Input name="groupLabel" maxLength={100} defaultValue={guest.groupLabel} />
          <FieldError errors={fe} name="groupLabel" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {t("form.partyCap")}
          <Input name="partyCap" type="number" min={1} max={50} required defaultValue={guest.partyCap} />
          <FieldError errors={fe} name="partyCap" />
        </label>
        <fieldset className="flex flex-col gap-1 text-sm sm:col-span-2">
          <legend className="mb-1">{t("form.events")}</legend>
          {events.length === 0 && <span className="text-xs text-muted-foreground">{t("form.noEvents")}</span>}
          {events.map((e) => (
            <label key={e.id} className="flex items-center gap-2">
              <input type="checkbox" name="eventId" value={e.id} defaultChecked={guest.eventIds.includes(e.id)} />
              {e.label}
            </label>
          ))}
          <FieldError errors={fe} name="eventIds" />
        </fieldset>
        {!readOnly && (
          <div className="sm:col-span-2">
            <Button type="submit">{pending ? tw("saving") : editing ? tc("save") : t("form.submitNew")}</Button>
          </div>
        )}
      </fieldset>
      {readOnly && <p className="text-sm text-muted-foreground sm:col-span-2">{t("form.readOnly")}</p>}
      <div className="sm:col-span-2">
        <Result state={state} />
      </div>
    </form>
  );
}

export function RotateForm({ id }: { id: string }) {
  const t = useTranslations("guests");
  const [state, formProps, pending] = useActionForm(rotateGuestAction, {
    confirm: t("confirmRotate"),
  });
  return (
    <form {...formProps} className="flex flex-col gap-1">
      <input type="hidden" name="id" value={id} />
      <Button type="submit" variant="outline" size="sm" disabled={pending}>
        {t("rotate")}
      </Button>
      <Result state={state} />
    </form>
  );
}

export function AssignCodesForm() {
  const t = useTranslations("guests");
  const [state, formProps, pending] = useActionForm(assignInviteCodesAction);
  return (
    <form {...formProps} className="flex flex-col gap-1">
      <Button type="submit" variant="outline" disabled={pending}>
        {t("assignCodes")}
      </Button>
      <Result state={state} />
    </form>
  );
}

export function RevokeForm({ id }: { id: string }) {
  const t = useTranslations("guests");
  const [state, formProps, pending] = useActionForm(revokeGuestAction, {
    confirm: t("confirmRevoke"),
  });
  return (
    <form {...formProps} className="flex flex-col gap-1">
      <input type="hidden" name="id" value={id} />
      <Button type="submit" variant="destructive" size="sm" disabled={pending}>
        {t("revoke")}
      </Button>
      <Result state={state} />
    </form>
  );
}
