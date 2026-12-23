"use client";
import { useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { authClient } from "@/lib/auth-client";

export default function ForgotPasswordPage() {
  const t = useTranslations("auth");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const form = new FormData(e.currentTarget);
    try {
      const { error } = await authClient.requestPasswordReset({
        email: String(form.get("email")),
        redirectTo: "/reset-password",
      });
      // Only a 429 is worth showing; any other answer must look like success.
      if (error?.status === 429) return setError(t("forgot.tooMany"));
      setSent(true);
    } catch {
      setError(t("forgot.failed"));
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="flex flex-col gap-4">
      <div className="flex justify-end">
        <LocaleSwitcher />
      </div>
      <h1 className="font-display text-xl font-semibold text-foreground">{t("forgot.title")}</h1>
      {sent ? (
        <p role="status" className="text-sm">
          {t("forgot.sent")}
        </p>
      ) : (
        <form onSubmit={onSubmit} className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-sm">
            {t("forgot.email")}
            <Input name="email" type="email" required autoComplete="email" placeholder={t("forgot.email")} />
          </label>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <Button disabled={loading} className="h-11 w-full md:h-9">
            {loading ? t("forgot.submitting") : t("forgot.submit")}
          </Button>
        </form>
      )}
      <Link href="/login" className="inline-flex min-h-11 items-center text-sm text-primary underline">
        {t("forgot.back")}
      </Link>
    </main>
  );
}
