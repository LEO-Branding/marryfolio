"use client";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useActionForm } from "@/lib/use-action-form";
import { requestSignupAction } from "./actions";

export function SignupForm() {
  const t = useTranslations("auth");
  const [state, formProps, pending] = useActionForm(requestSignupAction);
  const fe = state && !state.ok ? (state.fieldErrors ?? {}) : {};
  const err = (k: string) =>
    fe[k] ? (
      <span role="alert" className="text-xs text-destructive">
        {fe[k]}
      </span>
    ) : null;
  const link = (href: string) =>
    function LegalLink(chunks: React.ReactNode) {
      // A new tab keeps what is already typed.
      return (
        <Link href={href} target="_blank" className="text-primary underline">
          {chunks}
        </Link>
      );
    };

  if (state?.ok)
    return (
      <p role="status" className="text-sm">
        {state.message}
      </p>
    );

  return (
    <form {...formProps} className="flex flex-col gap-3">
      <label className="flex flex-col gap-1 text-sm">
        {t("signup.email")}
        <Input name="email" type="email" required maxLength={254} autoComplete="email" />
        {err("email")}
      </label>
      <label className="flex min-h-11 items-start gap-2 text-sm">
        <input type="checkbox" name="terms" required className="mt-0.5 size-4 shrink-0" />
        <span>{t.rich("signup.terms", { terms: link("/terms"), privacy: link("/privacy") })}</span>
      </label>
      {err("terms")}
      {state && !state.ok && (
        <p role="alert" className="text-sm text-destructive">
          {state.error}
        </p>
      )}
      <Button disabled={pending} className="h-11 w-full md:h-9">
        {pending ? t("signup.submitting") : t("signup.submit")}
      </Button>
    </form>
  );
}
