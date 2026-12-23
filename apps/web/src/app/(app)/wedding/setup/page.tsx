import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getWedding } from "@app/module-wedding";
import { Forbidden } from "@/components/forbidden";
import { appLocale } from "@/lib/app-locale";
import { getContext } from "@/lib/context";
import { SetupForm } from "../wedding-forms";

export default async function WeddingSetupPage() {
  const ctx = await getContext();
  if (!ctx.policy.can(ctx.role, "wedding.read")) return <Forbidden />;
  if (await getWedding(ctx)) redirect("/wedding");
  const t = await getTranslations({ locale: await appLocale(), namespace: "wedding" });

  return (
    <div className="flex max-w-xl flex-col gap-4">
      <h1 className="text-xl font-semibold">{t("setup.heading")}</h1>
      {ctx.policy.can(ctx.role, "wedding.write") ? (
        <>
          <p className="text-sm text-zinc-500">{t("setup.intro")}</p>
          <SetupForm />
        </>
      ) : (
        <p className="text-sm">{t("setup.noPermission")}</p>
      )}
    </div>
  );
}
