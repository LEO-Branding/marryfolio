"use client";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useActionForm } from "@/lib/use-action-form";
import { acceptInviteAction } from "./actions";

export function InviteForm({ token }: { token: string }) {
  const t = useTranslations("auth");
  const [state, formProps, pending] = useActionForm(acceptInviteAction);
  const fe = state && !state.ok ? (state.fieldErrors ?? {}) : {};
  const err = (k: string) =>
    fe[k] ? (
      <span role="alert" className="text-xs text-destructive">
        {fe[k]}
      </span>
    ) : null;

  return (
    <form {...formProps} className="flex flex-col gap-3">
      <input type="hidden" name="token" value={token} />
      <label className="flex flex-col gap-1 text-sm">
        {t("invite.name")}
        <Input name="name" required autoComplete="name" />
        {err("name")}
      </label>
      <label className="flex flex-col gap-1 text-sm">
        {t("invite.password")}
        <Input
          name="password"
          type="password"
          required
          minLength={10}
          maxLength={128}
          autoComplete="new-password"
        />
        {err("password")}
      </label>
      {state && !state.ok && (
        <p role="alert" className="text-sm text-destructive">
          {state.error}
        </p>
      )}
      <Button disabled={pending} className="h-11 w-full md:h-9">
        {pending ? t("invite.creating") : t("invite.create")}
      </Button>
    </form>
  );
}
