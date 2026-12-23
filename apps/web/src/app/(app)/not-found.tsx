import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { appLocale } from "@/lib/app-locale";

// notFound() inside the workspace renders here, in the shell and the workspace language; the root not-found
// only knows the request locale, which can differ from the wedding's default.
export default async function WorkspaceNotFound() {
  const t = await getTranslations({ locale: await appLocale(), namespace: "auth" });
  return (
    <div className="flex max-w-md flex-col gap-3">
      <h1 className="text-xl font-semibold">{t("notFound.title")}</h1>
      <p className="text-sm">{t("notFound.body")}</p>
      <Link href="/overview" className="text-sm underline">
        {t("notFound.home")}
      </Link>
    </div>
  );
}
