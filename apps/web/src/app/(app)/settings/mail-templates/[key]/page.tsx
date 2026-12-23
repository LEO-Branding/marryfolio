import Link from "next/link";
import { notFound } from "next/navigation";
import { mailTemplates } from "@app/app-config";
import { NotFoundError, ValidationError, localize, renderTemplate, type MailTemplateDef } from "@app/core";
import { pickLocale } from "@app/shared/locale";
import { getTranslations } from "next-intl/server";
import { Forbidden } from "@/components/forbidden";
import { appLocale } from "@/lib/app-locale";
import { getContext } from "@/lib/context";
import { db } from "@/lib/server";
import { LocaleTabs } from "../locale-tabs";
import { TemplateForm } from "../template-forms";

export default async function MailTemplatePage({
  params,
  searchParams,
}: {
  params: Promise<{ key: string }>;
  searchParams: Promise<{ locale?: string }>;
}) {
  const ctx = await getContext();
  if (!ctx.policy.can(ctx.role, "mailTemplates.manage")) return <Forbidden />;
  const locale = pickLocale([(await searchParams).locale], "vi");
  let key: string;
  try {
    key = decodeURIComponent((await params).key);
  } catch {
    notFound();
  }
  let def: MailTemplateDef;
  try {
    def = mailTemplates.get(key);
  } catch (err) {
    if (err instanceof NotFoundError) notFound();
    throw err;
  }
  // Platform templates are not tenant-editable: the page does not exist for them.
  if (def.scope !== "tenant") notFound();
  const uiLocale = await appLocale();
  const t = await getTranslations({ locale: uiLocale, namespace: "settings" });
  const eff = await mailTemplates.effective(db, ctx.tenantId, key, locale);
  // Sample values are the variable names in angle brackets; the preview shows the saved template.
  const sample = Object.fromEntries(Object.keys(def.variables).map((n) => [n, `<${n}>`]));
  // A stored override can go stale (a variable removed by a vertical); the editor must stay usable to fix it.
  let preview: { subject: string; text: string } | null = null;
  try {
    preview = renderTemplate(eff.subject, eff.body, sample);
  } catch (err) {
    if (!(err instanceof ValidationError)) throw err;
  }

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div>
        <Link href={`/settings/mail-templates?locale=${locale}`} className="text-sm underline">
          {t("mailTemplates.title")}
        </Link>
        <h1 className="text-xl font-semibold">{localize(def.label, uiLocale)}</h1>
      </div>
      <LocaleTabs basePath={`/settings/mail-templates/${encodeURIComponent(key)}`} active={locale} />
      <TemplateForm
        key={locale}
        templateKey={key}
        locale={locale}
        subject={eff.subject} body={eff.body} overridden={eff.overridden} />
      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">{t("mailTemplates.variables")}</h2>
        <table className="text-sm">
          <tbody>
            {Object.entries(def.variables).map(([name, description]) => (
              <tr key={name}>
                <td className="pr-4 font-mono">{`{{${name}}}`}</td>
                <td className="text-zinc-600">{localize(description, uiLocale)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">{t("mailTemplates.preview")}</h2>
        {preview ? (
          <div className="rounded border p-3 text-sm">
            <p className="font-medium">{preview.subject}</p>
            <pre className="mt-2 whitespace-pre-wrap font-sans">{preview.text}</pre>
          </div>
        ) : (
          <p className="text-sm text-destructive">
            {t("mailTemplates.staleVariables")}
          </p>
        )}
      </section>
    </div>
  );
}
