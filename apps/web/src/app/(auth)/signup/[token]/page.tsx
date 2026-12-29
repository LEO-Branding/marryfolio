import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { peekSignup } from "@app/core";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { requestLocale } from "@/lib/app-locale";
import { errorMessage } from "@/lib/errors";
import { db } from "@/lib/server";
import { publicSignup } from "@/lib/signup-config";
import { CompleteForm } from "./complete-form";

export const dynamic = "force-dynamic";

// Not "no-referrer": a plain form post would then send `Origin: null`, which Next rejects.
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "same-origin" };

export default async function CompleteSignupPage({ params }: { params: Promise<{ token: string }> }) {
  if (!publicSignup()) notFound();
  const { token } = await params;
  const locale = await requestLocale();
  const t = await getTranslations({ locale, namespace: "auth" });
  let email: string | null = null;
  let error: string | null = null;
  try {
    // Reading only: a mail scanner that opens the link must not use it up.
    email = (await peekSignup(db, token)).email;
  } catch (err) {
    error = errorMessage(err, locale);
  }

  return (
    <main className="flex flex-col gap-4">
      <div className="flex justify-end">
        <LocaleSwitcher />
      </div>
      <h1 className="font-display text-xl font-semibold text-foreground">{t("signup.completeTitle")}</h1>
      {email ? (
        <>
          <p className="text-sm break-all">
            {t.rich("signup.completeEmail", { email, b: (chunks) => <strong>{chunks}</strong> })}
          </p>
          <CompleteForm token={token} country={locale === "ja" ? "jp" : "vn"} />
        </>
      ) : (
        <>
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
          <Link href="/signup" className="inline-flex min-h-11 items-center text-sm text-primary underline">
            {t("signup.again")}
          </Link>
        </>
      )}
    </main>
  );
}
