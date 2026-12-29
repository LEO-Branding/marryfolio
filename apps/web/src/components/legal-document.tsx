import { getLocale, getTranslations } from "next-intl/server";
import { appName } from "@app/app-config";
import type { Locale } from "@app/shared/locale";
import { extraLegalSections } from "@/lib/edition-ui";
import { legalDetails, type LegalDetails } from "@/lib/signup-config";

export type LegalSection = { title: string; body: string };

type Labels = Record<"heading" | "name" | "address" | "email" | "phone" | "effectiveDate", string>;

function Details({ details, labels }: { details: LegalDetails; labels: Labels }) {
  const rows = [
    [labels.name, details.name],
    [labels.address, details.address],
    [
      labels.email,
      <a key="mail" href={`mailto:${details.email}`} className="text-primary underline underline-offset-4">
        {details.email}
      </a>,
    ],
    ...(details.phone ? [[labels.phone, details.phone]] : []),
    [labels.effectiveDate, details.effectiveDate],
  ] as const;
  return (
    <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[10rem_1fr] [&_dd]:break-words">
      {rows.map(([label, value]) => (
        <div key={label as string} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="mb-2 sm:mb-0">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** One legal page: title, introduction, sections and the operator block every page carries. */
export async function legalDocument(page: "terms" | "privacy" | "operator", sectionIds: readonly string[] = []) {
  const t = await getTranslations("legal");
  // Section ids are data here, so the message keys are built at run time.
  const text = t as unknown as (key: string, values?: { app: string }) => string;
  const sections: LegalSection[] = sectionIds.map((id) => ({
    title: text(`${page}.sections.${id}.title`),
    body: text(`${page}.sections.${id}.body`, { app: appName }),
  }));
  sections.push(...extraLegalSections(page, (await getLocale()) as Locale));
  const labels: Labels = {
    heading: t("details.heading"),
    name: t("details.name"),
    address: t("details.address"),
    email: t("details.email"),
    phone: t("details.phone"),
    effectiveDate: t("details.effectiveDate"),
  };
  return (
    <article className="flex flex-col gap-6">
      <h1 className="font-display text-2xl font-semibold">{text(`${page}.title`)}</h1>
      <p className="text-sm">{text(`${page}.intro`, { app: appName })}</p>
      {sections.map((s) => (
        <section key={s.title} className="flex flex-col gap-2">
          <h2 className="text-base font-semibold">{s.title}</h2>
          <p className="text-sm">{s.body}</p>
        </section>
      ))}
      <section className="flex flex-col gap-2 border-t border-border pt-4">
        <h2 className="text-base font-semibold">{labels.heading}</h2>
        <Details details={legalDetails()} labels={labels} />
      </section>
    </article>
  );
}
