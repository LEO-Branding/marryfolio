import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { requestLocale } from "@/lib/app-locale";

export default async function NotFound() {
  const t = await getTranslations({ locale: await requestLocale(), namespace: "auth" });
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-sm flex-col justify-center gap-3 p-6">
      <h1 className="text-xl font-semibold">{t("notFound.title")}</h1>
      <p className="text-sm">{t("notFound.body")}</p>
      <Link href="/overview" className="text-sm underline">
        {t("notFound.home")}
      </Link>
    </main>
  );
}
