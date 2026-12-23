import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getTemplate } from "@app/invitation-templates";
import { getWedding, isLive, listEvents } from "@app/module-wedding";
import { Forbidden } from "@/components/forbidden";
import { appLocale } from "@/lib/app-locale";
import { getContext } from "@/lib/context";
import { formatDateTimeIn } from "@/lib/format";
import { SampleImageLeftovers, SampleLeftovers } from "./sample-leftovers";
import { PublishForms, SettingsForm } from "./wedding-forms";

export default async function WeddingPage() {
  const ctx = await getContext();
  if (!ctx.policy.can(ctx.role, "wedding.read")) return <Forbidden />;
  const wedding = await getWedding(ctx);
  if (!wedding) redirect("/wedding/setup");
  const locale = await appLocale();
  const t = await getTranslations({ locale, namespace: "wedding" });
  const events = await listEvents(ctx);
  const tpl = wedding.templateId === null ? null : getTemplate(wedding.templateId);
  const live = isLive(wedding);
  const status = live
    ? t("overview.published", { date: formatDateTimeIn(wedding.publishedAt!, ctx.timezone) })
    : wedding.unpublishedAt !== null
      ? t("overview.unpublished")
      : t("overview.draft");

  const links = [
    { href: "/wedding/events", label: t("nav.events") },
    { href: "/wedding/template", label: t("nav.template") },
    { href: "/wedding/content", label: t("nav.content") },
  ];

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <h1 className="text-xl font-semibold">{wedding.title}</h1>
      <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2 text-sm">
        <dt className="text-zinc-500">{t("overview.market")}</dt>
        <dd>{t(`markets.${wedding.market}` as "markets.vn")}</dd>
        <dt className="text-zinc-500">{t("overview.slug")}</dt>
        <dd>
          <code>/i/{wedding.slug}</code>
        </dd>
        <dt className="text-zinc-500">{t("overview.template")}</dt>
        <dd>{tpl ? tpl.name[locale] : t("overview.noTemplate")}</dd>
        <dt className="text-zinc-500">{t("overview.events")}</dt>
        <dd>{events.length}</dd>
        <dt className="text-zinc-500">{t("overview.status")}</dt>
        <dd>{status}</dd>
      </dl>

      {tpl && <SampleLeftovers content={wedding.content} locale={locale} showLink={ctx.policy.can(ctx.role, "wedding.write")} />}

      <nav className="flex flex-wrap gap-2 text-sm">
        {links.map((l) => (
          <Link key={l.href} href={l.href} className="rounded border px-3 py-2 hover:bg-zinc-100 dark:hover:bg-zinc-800">
            {l.label}
          </Link>
        ))}
        {/* A plain anchor: the preview is a full HTML document, not an app page. */}
        <a href="/wedding/preview" target="_blank" rel="noopener" className="rounded border px-3 py-2 hover:bg-zinc-100 dark:hover:bg-zinc-800">
          {t("nav.preview")}
        </a>
      </nav>

      {ctx.policy.can(ctx.role, "wedding.publish") && (
        <section className="flex flex-col gap-2">
          <SampleImageLeftovers
            content={wedding.content}
            templateId={wedding.templateId}
            locale={locale}
            showLink={ctx.policy.can(ctx.role, "wedding.write")}
          />
          {live && <p className="text-sm text-zinc-500">{t("overview.publishedNote")}</p>}
          <PublishForms live={live} />
        </section>
      )}

      {ctx.policy.can(ctx.role, "wedding.write") && (
        <section className="flex flex-col gap-3">
          <h2 className="font-medium">{t("settings.heading")}</h2>
          <SettingsForm
            values={{
              title: wedding.title,
              defaultLocale: wedding.defaultLocale,
              rsvpDeadline: wedding.rsvpDeadline ?? "",
              rsvpAskAddress: wedding.rsvpAskAddress,
              noindex: wedding.noindex,
            }}
          />
        </section>
      )}
    </div>
  );
}
