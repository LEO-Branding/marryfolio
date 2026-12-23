import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { listTemplates } from "@app/invitation-templates";
import { getWedding } from "@app/module-wedding";
import { Forbidden } from "@/components/forbidden";
import { appLocale } from "@/lib/app-locale";
import { getContext } from "@/lib/context";
import { ChooseTemplateForm } from "../wedding-forms";

export default async function WeddingTemplatePage() {
  const ctx = await getContext();
  if (!ctx.policy.can(ctx.role, "wedding.read")) return <Forbidden />;
  const wedding = await getWedding(ctx);
  if (!wedding) redirect("/wedding/setup");
  const locale = await appLocale();
  const t = await getTranslations({ locale, namespace: "wedding" });
  const canWrite = ctx.policy.can(ctx.role, "wedding.write");
  // Only the wedding's own family: setTemplate rejects the other one anyway.
  const templates = listTemplates().filter((tpl) => tpl.family === wedding.market);

  return (
    <div className="flex flex-col gap-6">
      <Link href="/wedding" className="text-sm text-zinc-500 hover:underline">
        {t("back")}
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold">{t("template.heading")}</h1>
        <p className="text-sm text-zinc-500">{t("template.intro")}</p>
      </div>
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {templates.map((tpl) => {
          const current = tpl.id === wedding.templateId;
          return (
            <li
              key={tpl.id}
              className={`flex flex-col gap-3 rounded border p-3 ${current ? "border-zinc-900 dark:border-zinc-100" : "border-zinc-200 dark:border-zinc-800"}`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- static template asset under /t/ */}
              <img src={tpl.previewPath} alt={tpl.name[locale]} className="aspect-[1200/630] w-full rounded object-cover" />
              <div className="flex items-center justify-between">
                <span className="font-medium">{tpl.name[locale]}</span>
                {current && <span className="text-xs text-zinc-500">{t("template.current")}</span>}
              </div>
              {canWrite && !current && <ChooseTemplateForm templateId={tpl.id} />}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
