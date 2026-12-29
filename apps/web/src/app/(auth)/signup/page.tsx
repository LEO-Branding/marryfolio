import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { requestLocale } from "@/lib/app-locale";
import { publicSignup } from "@/lib/signup-config";
import { SignupForm } from "./signup-form";

// The flag is read per request: one image serves deployments with and without public sign-up.
export const dynamic = "force-dynamic";

export default async function SignupPage() {
  if (!publicSignup()) notFound();
  const t = await getTranslations({ locale: await requestLocale(), namespace: "auth" });
  return (
    <main className="flex flex-col gap-4">
      <div className="flex justify-end">
        <LocaleSwitcher />
      </div>
      <h1 className="font-display text-xl font-semibold text-foreground">{t("signup.title")}</h1>
      <p className="text-sm">{t("signup.intro")}</p>
      <SignupForm />
      <Link href="/login" className="inline-flex min-h-11 items-center text-sm text-primary underline">
        {t("signup.login")}
      </Link>
    </main>
  );
}
