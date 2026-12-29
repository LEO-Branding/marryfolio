"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { loginErrorKey } from "@/lib/auth-errors";
import { signIn } from "@/lib/auth-client";
import { safeReturnPath } from "@/lib/return-path";

export function LoginForm({ signup }: { signup: boolean }) {
  const router = useRouter();
  const t = useTranslations("auth");
  const tErr = useTranslations("errors");
  const next = safeReturnPath(useSearchParams().get("next"));
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const form = new FormData(e.currentTarget);
    try {
      const { error } = await signIn.email({
        email: String(form.get("email")),
        password: String(form.get("password")),
      });
      if (error) return setError(tErr(`login.${loginErrorKey(error)}`));
      router.push(next ?? "/overview");
    } catch {
      setError(tErr("login.failed"));
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="flex flex-col gap-4">
      <div className="flex justify-end">
        <LocaleSwitcher />
      </div>
      <h1 className="font-display text-xl font-semibold text-foreground">{t("login.title")}</h1>
      <form onSubmit={onSubmit} className="flex flex-col gap-3">
        <label className="flex flex-col gap-1 text-sm">
          {t("login.email")}
          <Input name="email" type="email" required autoComplete="email" placeholder={t("login.email")} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {t("login.password")}
          <Input
            name="password"
            type="password"
            required
            autoComplete="current-password"
            placeholder={t("login.password")}
          />
        </label>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <Button disabled={loading} className="h-11 w-full md:h-9">
          {loading ? t("login.submitting") : t("login.submit")}
        </Button>
      </form>
      <Link href="/forgot-password" className="inline-flex min-h-11 items-center text-sm text-primary underline">
        {t("login.forgot")}
      </Link>
      {signup && (
        <Link href="/signup" className="inline-flex min-h-11 items-center text-sm text-primary underline">
          {t("login.signup")}
        </Link>
      )}
    </main>
  );
}
