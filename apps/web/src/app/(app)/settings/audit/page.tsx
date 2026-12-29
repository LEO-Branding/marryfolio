import Link from "next/link";
import { listAudit, listAuditActors } from "@app/core";
import { isIsoDate } from "@app/shared/dates";
import { getTranslations } from "next-intl/server";
import { Forbidden } from "@/components/forbidden";
import { appLocale } from "@/lib/app-locale";
import { getContext } from "@/lib/context";
import { extraAuditFilter, extraAuditLabel } from "@/lib/edition-ui";
import { formatDateTimeFor } from "@/lib/format";

// Codes written by core and the modules; labels live in `settings.audit.events.<group>.<name>`.
const AUDIT_CODES = [
  "invite.create",
  "invite.accept",
  "member.role",
  "member.disable",
  "member.enable",
  "settings.update",
  "tenant.profile",
  "template.save",
  "template.reset",
  "tenant.create",
  "tenant.rename",
  "tenant.reinvite",
  "tenant.suspend",
  "tenant.unsuspend",
  "user.ban",
  "user.unban",
  "import.commit",
  "file.delete",
  "wedding.create",
  "wedding.settings",
  "wedding.content",
  "wedding.template",
  "wedding.publish",
  "wedding.unpublish",
  "event.create",
  "event.update",
  "event.delete",
  "guest.create",
  "guest.update",
  "guest.revoke",
  "guest.rotateToken",
  "rsvp.submit",
  "signup.complete",
];

type Params = Record<string, string | string[] | undefined>;

const one = (v: string | string[] | undefined): string | undefined =>
  (Array.isArray(v) ? v[0] : v) || undefined;

export default async function AuditPage({ searchParams }: { searchParams: Promise<Params> }) {
  const ctx = await getContext();
  if (!ctx.policy.can(ctx.role, "audit.read")) return <Forbidden />;
  const locale = await appLocale();
  const t = await getTranslations({ locale, namespace: "settings" });
  const codes = [...AUDIT_CODES, ...extraAuditFilter()];
  const eventLabel = (code: string) =>
    AUDIT_CODES.includes(code) ? t(`audit.events.${code}`) : (extraAuditLabel(code, locale) ?? code);
  const sp = await searchParams;
  const action = one(sp.action);
  const actorUserId = one(sp.actor);
  const fromRaw = one(sp.from);
  const toRaw = one(sp.to);
  // A hand-edited bad date is dropped instead of failing the page.
  const from = fromRaw && isIsoDate(fromRaw) ? fromRaw : undefined;
  const to = toRaw && isIsoDate(toRaw) ? toRaw : undefined;
  const page = Math.max(1, Number.parseInt(one(sp.page) ?? "1", 10) || 1);

  const [{ rows, hasNext }, actors] = await Promise.all([
    listAudit(ctx, { action, actorUserId, from, to, page }),
    listAuditActors(ctx),
  ]);

  const href = (p: number) => {
    const q = new URLSearchParams();
    if (action) q.set("action", action);
    if (actorUserId) q.set("actor", actorUserId);
    if (from) q.set("from", from);
    if (to) q.set("to", to);
    q.set("page", String(p));
    return `/settings/audit?${q.toString()}`;
  };

  return (
    <div className="flex max-w-5xl flex-col gap-6">
      <h1 className="text-xl font-semibold">{t("audit.title")}</h1>
      <form method="get" className="flex flex-wrap items-end gap-3 text-sm">
        <label className="flex flex-col gap-1">
          {t("audit.action")}
          <select name="action" defaultValue={action ?? ""} className="rounded border px-2 py-1">
            <option value="">{t("audit.all")}</option>
            {codes.map((value) => (
              <option key={value} value={value}>
                {eventLabel(value)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          {t("audit.actor")}
          <select name="actor" defaultValue={actorUserId ?? ""} className="rounded border px-2 py-1">
            <option value="">{t("audit.all")}</option>
            {actors.map((a) => (
              <option key={a.userId} value={a.userId}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          {t("audit.from")}
          <input type="date" name="from" defaultValue={from ?? ""} className="rounded border px-2 py-1" />
        </label>
        <label className="flex flex-col gap-1">
          {t("audit.to")}
          <input type="date" name="to" defaultValue={to ?? ""} className="rounded border px-2 py-1" />
        </label>
        <button type="submit" className="rounded border px-3 py-1">
          {t("audit.filter")}
        </button>
      </form>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("audit.empty")}</p>
      ) : (
        <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-border text-muted-foreground">
              <th className="py-2 pr-4 font-medium">{t("audit.time")}</th>
              <th className="py-2 pr-4 font-medium">{t("audit.actor")}</th>
              <th className="py-2 pr-4 font-medium">{t("audit.action")}</th>
              <th className="py-2 font-medium">{t("audit.target")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-border align-top">
                <td className="py-2 pr-4 whitespace-nowrap">{formatDateTimeFor(r.createdAt, ctx.timezone, locale)}</td>
                <td className="py-2 pr-4">{r.actorName ?? t("audit.system")}</td>
                <td className="py-2 pr-4">{eventLabel(r.action)}</td>
                <td className="py-2 break-all text-muted-foreground">
                  {r.targetType ? `${r.targetType}${r.targetId ? ` ${r.targetId}` : ""}` : ""}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}
      <nav className="flex gap-4 text-sm">
        {page > 1 && (
          <Link href={href(page - 1)} className="underline">
            {t("audit.prev")}
          </Link>
        )}
        {hasNext && (
          <Link href={href(page + 1)} className="underline">
            {t("audit.next")}
          </Link>
        )}
      </nav>
    </div>
  );
}
