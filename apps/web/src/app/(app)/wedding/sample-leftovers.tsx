import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { SAMPLE_PATH_KEYS, derivesShareTitle, sampleImageLeftovers, sampleLeftovers } from "@app/module-wedding/sample-text";
import { getTemplate } from "@app/invitation-templates";
import type { Locale } from "@app/shared/locale";
import { fieldLabelAtPath, imageFieldAtPath, schemaToFields } from "@/lib/schema-form";

/** Advisory list of draft fields that still hold a template's sample text; publishing is never blocked. */
export async function SampleLeftovers({
  content,
  locale,
  showLink,
}: {
  content: unknown;
  locale: Locale;
  showLink: boolean;
}) {
  // Render always replaces a sample share description, and the title once both names are set, so listing them
  // would be a warning the couple cannot clear.
  const derived = derivesShareTitle(content);
  const left = sampleLeftovers(content).filter(
    (p) => p !== "share.description" && !(derived && p === "share.title"),
  );
  if (left.length === 0) return null;
  const t = await getTranslations({ locale, namespace: "wedding" });
  const items = new Intl.ListFormat(locale, { style: "narrow", type: "conjunction" }).format(
    left.map((p) => t(`sampleLeft.paths.${SAMPLE_PATH_KEYS[p]}` as "sampleLeft.paths.families")),
  );
  return (
    <div
      role="status"
      className="flex flex-col gap-1 break-words rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100"
    >
      <p className="font-medium">{t("sampleLeft.title", { items })}</p>
      <p>{t("sampleLeft.hint")}</p>
      {showLink && (
        <Link href="/wedding/content" className="underline">
          {t("sampleLeft.edit")}
        </Link>
      )}
    </div>
  );
}

/**
 * Advisory list of image fields that still hold a template's sample image, each linking to its field in the editor.
 * The share image is only seen in link previews, so a couple never notices it; publishing is never blocked.
 */
export async function SampleImageLeftovers({
  content,
  templateId,
  locale,
  showLink,
}: {
  content: unknown;
  templateId: string | null;
  locale: Locale;
  showLink: boolean;
}) {
  const tpl = templateId === null ? null : getTemplate(templateId);
  if (!tpl) return null;
  const fields = schemaToFields(tpl.schema, locale);
  // Only image fields: a template's default music is an assets/ string too, and the couple may keep it.
  const paths = sampleImageLeftovers(content).filter((p) => imageFieldAtPath(fields, p));
  if (paths.length === 0) return null;
  const t = await getTranslations({ locale, namespace: "wedding" });
  const items = paths.map((p) => ({ path: p, label: fieldLabelAtPath(fields, p) ?? p }));
  const names = new Intl.ListFormat(locale, { style: "narrow", type: "conjunction" }).format(items.map((i) => i.label));
  // With the link list the names are already shown below, so the title only counts them.
  const title = showLink
    ? t("sampleLeft.imagesTitleCount", { count: items.length })
    : t("sampleLeft.imagesTitle", { items: names });
  return (
    <div
      role="status"
      className="flex flex-col gap-1 break-words rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100"
    >
      <p className="font-medium">{title}</p>
      <p>{t("sampleLeft.imagesHint")}</p>
      {showLink && (
        <ul className="list-disc pl-5">
          {items.map((i) => (
            <li key={i.path}>
              <Link href={`/wedding/content#field-${i.path}`} className="underline">
                {i.label}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
