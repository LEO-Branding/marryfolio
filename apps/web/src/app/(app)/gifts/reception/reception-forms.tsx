"use client";
import { Check } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import { RefusalLink, Result } from "@/components/action-result";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { useActionForm } from "@/lib/use-action-form";
import { cn } from "@/lib/utils";
import { checkInAction, receptionGiftAction, receptionLookupAction } from "../actions";

// Phone-first: the generated lg button is 36px, so every desk control is raised to a 44px target.
const field = "h-11 text-base md:text-base";
const deskButton = "min-h-11 w-full text-base";

export function LookupForm({ events, eventId }: { events: { id: string; label: string }[]; eventId: string }) {
  const t = useTranslations("gifts.desk");
  const [state, formProps, pending] = useActionForm(receptionLookupAction);
  const codeRef = useRef<HTMLInputElement>(null);
  // A miss keeps the typed code selected, so the next try overwrites it without a click.
  useEffect(() => {
    if (state && !state.ok) {
      codeRef.current?.focus();
      codeRef.current?.select();
    }
  }, [state]);
  return (
    <form {...formProps} className="flex flex-col gap-3">
      <label className="flex flex-col gap-1 text-sm text-muted-foreground">
        {t("event")}
        <NativeSelect name="eventId" defaultValue={eventId} className={cn(field, "text-foreground")}>
          {events.map((e) => (
            <option key={e.id} value={e.id}>
              {e.label}
            </option>
          ))}
        </NativeSelect>
      </label>
      <label className="flex flex-col gap-1 text-sm text-muted-foreground">
        {t("code")}
        {/* tracking-[0.3em] is the one arbitrary value: the spec spaces the five code characters wider than tracking-widest. */}
        <Input
          ref={codeRef}
          name="code"
          required
          autoFocus
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          placeholder={t("codeHint")}
          className="h-14 font-mono text-2xl tracking-[0.3em] text-foreground uppercase placeholder:text-base placeholder:tracking-normal placeholder:normal-case md:text-2xl"
        />
      </label>
      <Button size="lg" disabled={pending} className={deskButton}>
        {t("find")}
      </Button>
      <Result state={state} />
      <RefusalLink state={state} />
    </form>
  );
}

export function CheckInForm({ guestId, eventId, attended }: { guestId: string; eventId: string; attended: boolean }) {
  const t = useTranslations("gifts.desk");
  const [state, formProps, pending] = useActionForm(checkInAction);
  return (
    <form {...formProps} className="flex flex-col gap-2">
      <input type="hidden" name="guestId" value={guestId} />
      <input type="hidden" name="eventId" value={eventId} />
      <input type="hidden" name="attended" value={attended ? "false" : "true"} />
      <Button
        size="lg"
        variant={attended ? "outline" : "default"}
        disabled={pending}
        aria-pressed={attended}
        className={cn(deskButton, attended && "border-success text-success")}
      >
        {attended && <Check aria-hidden />}
        {t("attended")}
      </Button>
      <Result state={state} />
      <RefusalLink state={state} />
    </form>
  );
}

export function EnvelopeForm({ guestId, currency }: { guestId: string; currency: string }) {
  const t = useTranslations("gifts.desk");
  const [state, formProps, pending] = useActionForm(receptionGiftAction);
  const symbol = currency === "JPY" ? "¥" : currency === "VND" ? "₫" : currency;
  return (
    <form {...formProps} className="flex flex-col gap-3">
      <input type="hidden" name="guestId" value={guestId} />
      <input type="hidden" name="currency" value={currency} />
      <label className="flex flex-col gap-1 text-sm text-muted-foreground">
        {t("amount")} ({currency})
        <span className="relative">
          <Input
            name="amount"
            required
            inputMode="numeric"
            autoComplete="off"
            className={cn(field, "pr-10 text-foreground tabular-nums")}
          />
          <span
            aria-hidden
            className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-base text-muted-foreground"
          >
            {symbol}
          </span>
        </span>
      </label>
      <Button size="lg" variant="secondary" disabled={pending} className={deskButton}>
        {t("save")}
      </Button>
      <Result state={state} />
      <RefusalLink state={state} />
    </form>
  );
}
