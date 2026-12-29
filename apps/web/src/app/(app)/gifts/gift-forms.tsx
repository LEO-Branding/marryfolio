"use client";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect } from "react";
import { RefusalLink, Result } from "@/components/action-result";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import type { ActionState } from "@/lib/action";
import { useActionForm } from "@/lib/use-action-form";
import { createGiftAction, deleteGiftAction, resolveReviewAction, updateGiftAction } from "./actions";

const labelClass = "flex flex-col gap-1 text-sm font-medium text-foreground";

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

export type GiftValues = {
  id: string;
  guestId: string;
  amount: string;
  currency: string;
  method: string;
  receivedOn: string;
  side: string;
  payerName: string;
  note: string;
};

export type GiftFormOptions = {
  guests: { id: string; label: string }[];
  methods: { value: string; label: string }[];
  sides: { value: string; label: string }[];
};

export function GiftForm({
  gift,
  options,
  readOnly = false,
  amountLocked = false,
  planLocked = false,
}: {
  gift: GiftValues;
  options: GiftFormOptions;
  readOnly?: boolean;
  /** An imported entry keeps the statement's money: the module rejects a changed amount or currency. */
  amountLocked?: boolean;
  /** Read-only for lack of plan, which the page says itself: the permission sentence would be wrong. */
  planLocked?: boolean;
}) {
  const t = useTranslations("gifts");
  const tc = useTranslations("common");
  const editing = gift.id !== "";
  const [state, formProps, pending] = useActionForm(editing ? updateGiftAction : createGiftAction);
  const fe = errorsOf(state);
  const router = useRouter();
  useEffect(() => {
    if (!editing && state?.ok) router.push("/gifts");
  }, [editing, state, router]);

  return (
    <form
      {...formProps}
      className="grid max-w-3xl gap-3 rounded-xl bg-card p-4 ring-1 ring-foreground/10 sm:grid-cols-2"
    >
      {editing && <input type="hidden" name="id" value={gift.id} />}
      <fieldset disabled={readOnly || pending} className="contents">
        <label className={`${labelClass} sm:col-span-2`}>
          {t("form.guest")}
          {/* Always submitted: update replaces the guest, so omitting it would clear it. */}
          <NativeSelect name="guestId" defaultValue={gift.guestId}>
            <option value="">{t("form.noGuest")}</option>
            {options.guests.map((g) => (
              <option key={g.id} value={g.id}>
                {g.label}
              </option>
            ))}
          </NativeSelect>
          <FieldError errors={fe} name="guestId" />
        </label>
        <label className={labelClass}>
          {t("form.amount")}
          <Input name="amount" required inputMode="numeric" defaultValue={gift.amount} readOnly={amountLocked} />
          <span className="text-xs font-normal text-muted-foreground">{t("form.amountHint")}</span>
          <FieldError errors={fe} name="amount" />
        </label>
        <label className={labelClass}>
          {t("form.currency")}
          <Input
            name="currency"
            required
            maxLength={3}
            pattern="[A-Z]{3}"
            defaultValue={gift.currency}
            readOnly={amountLocked}
          />
          <FieldError errors={fe} name="currency" />
        </label>
        <label className={labelClass}>
          {t("form.method")}
          <NativeSelect name="method" defaultValue={gift.method}>
            {options.methods.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </NativeSelect>
          <FieldError errors={fe} name="method" />
        </label>
        <label className={labelClass}>
          {t("form.receivedOn")}
          <Input name="receivedOn" type="date" defaultValue={gift.receivedOn} />
          <FieldError errors={fe} name="receivedOn" />
        </label>
        <label className={labelClass}>
          {t("form.side")}
          <NativeSelect name="side" defaultValue={gift.side}>
            <option value="">{t("form.sideAuto")}</option>
            {options.sides.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </NativeSelect>
          <FieldError errors={fe} name="side" />
        </label>
        <label className={labelClass}>
          {t("form.payerName")}
          <Input name="payerName" maxLength={200} defaultValue={gift.payerName} />
          <FieldError errors={fe} name="payerName" />
        </label>
        <label className={`${labelClass} sm:col-span-2`}>
          {t("form.note")}
          <Input name="note" maxLength={500} defaultValue={gift.note} />
          <FieldError errors={fe} name="note" />
        </label>
        {!readOnly && (
          <div className="sm:col-span-2">
            <Button>{editing ? tc("save") : t("form.submitNew")}</Button>
          </div>
        )}
      </fieldset>
      {readOnly && !planLocked && <p className="text-sm text-muted-foreground sm:col-span-2">{t("form.readOnly")}</p>}
      <div className="sm:col-span-2">
        <Result state={state} />
        <RefusalLink state={state} />
      </div>
    </form>
  );
}

export function ReopenGiftForm({ id }: { id: string }) {
  const t = useTranslations("gifts");
  const [state, formProps, pending] = useActionForm(resolveReviewAction);
  return (
    <form {...formProps} className="flex flex-col gap-1">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="kind" value="reopen" />
      <div>
        <Button type="submit" variant="outline" disabled={pending}>
          {t("reopen")}
        </Button>
      </div>
      <Result state={state} />
      <RefusalLink state={state} />
    </form>
  );
}

export function DeleteGiftForm({ id }: { id: string }) {
  const t = useTranslations("gifts");
  const router = useRouter();
  const [state, formProps, pending] = useActionForm(deleteGiftAction, {
    confirm: t("confirmDelete"),
  });
  useEffect(() => {
    if (state?.ok) router.push("/gifts");
  }, [state, router]);
  return (
    <form {...formProps} className="flex flex-col gap-1">
      <input type="hidden" name="id" value={id} />
      <Button type="submit" variant="destructive" disabled={pending}>
        {t("delete")}
      </Button>
      <Result state={state} />
    </form>
  );
}
