import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { appLocale } from "@/lib/app-locale";

export async function Forbidden() {
  const t = await getTranslations({ locale: await appLocale(), namespace: "auth" });
  return (
    <div className="flex flex-col gap-3">
      <p role="alert" className="text-sm">
        {t("forbidden.message")}
      </p>
      <Link href="/overview" className="text-sm underline">
        {t("forbidden.home")}
      </Link>
    </div>
  );
}
