import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getTemplate } from "@app/invitation-templates";
import { getWedding } from "@app/module-wedding";
import { sampleImageValues } from "@app/module-wedding/sample-text";
import { Forbidden } from "@/components/forbidden";
import { SchemaForm } from "@/components/schema-form";
import { appLocale } from "@/lib/app-locale";
import { getContext } from "@/lib/context";
import { contentToFormValues, schemaToFields } from "@/lib/schema-form";
import { saveContentAction } from "../actions";
import { SampleLeftovers } from "../sample-leftovers";

export default async function WeddingContentPage() {
  const ctx = await getContext();
  if (!ctx.policy.can(ctx.role, "wedding.read")) return <Forbidden />;
  const wedding = await getWedding(ctx);
  if (!wedding) redirect("/wedding/setup");
  const locale = await appLocale();
  const t = await getTranslations({ locale, namespace: "wedding" });
  const tc = await getTranslations({ locale, namespace: "common" });
  const tpl = wedding.templateId === null ? null : getTemplate(wedding.templateId);

  if (!tpl) {
    return (
      <div className="flex max-w-3xl flex-col gap-4">
        <h1 className="text-xl font-semibold">{t("content.heading")}</h1>
        <p className="text-sm">{t("content.noTemplate")}</p>
        <Link href="/wedding/template" className="text-sm underline">
          {t("content.chooseTemplate")}
        </Link>
      </div>
    );
  }

  const fields = schemaToFields(tpl.schema, locale);
  const content = wedding.content ?? {};
  const contentLocale = content.locale === "ja" ? tc("languageJa") : content.locale === "vi" ? tc("languageVi") : "—";
  const canWrite = ctx.policy.can(ctx.role, "wedding.write");
  const version = wedding.updatedAt.toISOString();

  return (
    <div className="flex flex-col gap-6">
      <Link href="/wedding" className="text-sm text-zinc-500 hover:underline">
        {t("back")}
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold">
          {t("content.heading")} · {tpl.name[locale]}
        </h1>
        <p className="text-sm text-zinc-500">
          {t("content.locale")}: {contentLocale}
        </p>
        {!canWrite && <p className="text-sm text-zinc-500">{t("content.readOnly")}</p>}
      </div>
      <SampleLeftovers content={content} locale={locale} showLink={false} />
      <div className="grid gap-6 xl:grid-cols-2">
        <div className="max-w-2xl">
          <SchemaForm
            version={version}
            action={saveContentAction}
            fields={fields}
            values={contentToFormValues(fields, content)}
            canWrite={canWrite}
            optionLabels={{ groom: t("options.groom"), bride: t("options.bride"), both: t("options.both") }}
            text={{
              save: tc("save"),
              saving: t("saving"),
              addItem: t("content.addItem"),
              removeItem: t("content.removeItem"),
              imageUrl: t("content.imageUrl"),
              upload: t("content.upload"),
              uploading: t("content.uploading"),
              uploaded: t("content.uploaded"),
              removeImage: t("content.removeImage"),
              uploadFailed: t("content.uploadFailed"),
              changeImage: t("content.changeImage"),
              orPasteLink: t("content.orPasteLink"),
              sampleImage: t("content.sampleImage"),
            }}
            sampleImages={[...sampleImageValues()]}
          />
        </div>
        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between text-sm">
            <h2 className="font-medium">{t("content.preview")}</h2>
            <a href="/wedding/preview" target="_blank" rel="noopener" className="underline">
              {t("content.openPreview")}
            </a>
          </div>
          {/* Keyed by the draft version so a save reloads it. */}
          <iframe
            key={version}
            src="/wedding/preview"
            title={t("content.preview")}
            className="h-[80vh] w-full rounded border border-zinc-200 dark:border-zinc-800"
          />
        </section>
      </div>
    </div>
  );
}
