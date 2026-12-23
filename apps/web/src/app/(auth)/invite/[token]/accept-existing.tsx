"use client";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { useActionForm } from "@/lib/use-action-form";
import { acceptExistingInviteAction } from "./actions";

export function AcceptExistingInvite({ token }: { token: string }) {
  const t = useTranslations("auth");
  const [state, formProps, pending] = useActionForm(acceptExistingInviteAction);
  return (
    <form {...formProps} className="flex flex-col gap-3">
      <input type="hidden" name="token" value={token} />
      {state && !state.ok && (
        <p role="alert" className="text-sm text-destructive">
          {state.error}
        </p>
      )}
      <Button disabled={pending} className="h-11 w-full md:h-9">
        {pending ? t("invite.accepting") : t("invite.accept")}
      </Button>
    </form>
  );
}
