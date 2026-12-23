"use client";
import { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { authClient } from "@/lib/auth-client";

function ResetForm() {
  const router = useRouter();
  const t = useTranslations("auth");
  // better-auth redirects here with ?token=... or ?error=INVALID_TOKEN.
  const params = useSearchParams();
  const token = params.get("token");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  if (!token || params.get("error")) {
    return (
      <>
        <p role="alert" className="text-sm text-destructive">
          {t("reset.invalid")}
        </p>
        <Link href="/forgot-password" className="inline-flex min-h-11 items-center text-sm text-primary underline">
          {t("reset.resend")}
        </Link>
      </>
    );
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const password = String(form.get("password"));
    if (password !== String(form.get("confirm"))) return setError(t("reset.mismatch"));
    setLoading(true);
    setError(null);
    try {
      const { error } = await authClient.resetPassword({ newPassword: password, token: token! });
      if (error) return setError(error.code === "INVALID_TOKEN" ? t("reset.invalid") : t("reset.failed"));
      router.push("/login");
    } catch {
      setError(t("reset.failed"));
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <label className="flex flex-col gap-1 text-sm">
        {t("reset.newPassword")}
        <Input name="password" type="password" required minLength={8} maxLength={128} autoComplete="new-password" />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        {t("reset.confirm")}
        <Input name="confirm" type="password" required minLength={8} maxLength={128} autoComplete="new-password" />
      </label>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button disabled={loading} className="h-11 w-full md:h-9">
        {loading ? t("reset.submitting") : t("reset.submit")}
      </Button>
    </form>
  );
}

export default function ResetPasswordPage() {
  const t = useTranslations("auth");
  return (
    <main className="flex flex-col gap-4">
      <div className="flex justify-end">
        <LocaleSwitcher />
      </div>
      <h1 className="font-display text-xl font-semibold text-foreground">{t("reset.title")}</h1>
      <Suspense>
        <ResetForm />
      </Suspense>
    </main>
  );
}
