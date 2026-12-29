"use client";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { useActionForm } from "@/lib/use-action-form";
import { completeSignupAction } from "./actions";

export function CompleteForm({ token, country }: { token: string; country: "vn" | "jp" }) {
  const t = useTranslations("auth");
  const [state, formProps, pending] = useActionForm(completeSignupAction);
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
        {t("signup.name")}
        <Input name="name" required maxLength={200} autoComplete="name" />
        {err("name")}
      </label>
      <label className="flex flex-col gap-1 text-sm">
        {t("signup.password")}
        <Input name="password" type="password" required minLength={10} maxLength={128} autoComplete="new-password" />
        {err("password")}
      </label>
      <label className="flex flex-col gap-1 text-sm">
        {t("signup.workspaceName")}
        <Input name="workspaceName" required maxLength={80} />
        {err("workspaceName")}
      </label>
      <label className="flex flex-col gap-1 text-sm">
        {t("signup.country")}
        <NativeSelect name="country" defaultValue={country}>
          <option value="vn">{t("signup.countries.vn")}</option>
          <option value="jp">{t("signup.countries.jp")}</option>
        </NativeSelect>
        {err("country")}
      </label>
      {state && !state.ok && (
        <p role="alert" className="text-sm text-destructive">
          {state.error}{" "}
          {state.link && (
            <Link href={state.link.href} className="text-primary underline">
              {state.link.label}
            </Link>
          )}
        </p>
      )}
      <p className="text-sm">
        {t.rich("signup.consent", {
          // A new tab keeps what is already typed.
          terms: (chunks) => (
            <Link href="/terms" target="_blank" className="text-primary underline">
              {chunks}
            </Link>
          ),
          privacy: (chunks) => (
            <Link href="/privacy" target="_blank" className="text-primary underline">
              {chunks}
            </Link>
          ),
        })}
      </p>
      <Button disabled={pending} className="h-11 w-full md:h-9">
        {pending ? t("signup.creating") : t("signup.create")}
      </Button>
    </form>
  );
}
