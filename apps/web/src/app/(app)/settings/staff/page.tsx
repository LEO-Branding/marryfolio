import { listMembers } from "@app/core";
import { getTranslations } from "next-intl/server";
import { Forbidden } from "@/components/forbidden";
import { appLocale } from "@/lib/app-locale";
import { getContext } from "@/lib/context";
import { publicSignup } from "@/lib/signup-config";
import { roleOptions } from "@/lib/staff-labels";
import { InviteForm, MemberLockForm, RoleForm } from "../settings-forms";

export default async function StaffPage() {
  const ctx = await getContext();
  if (!ctx.policy.can(ctx.role, "staff.manage")) return <Forbidden />;
  const locale = await appLocale();
  const t = await getTranslations({ locale, namespace: "settings" });
  const roles = roleOptions(locale);
  const members = await listMembers(ctx);

  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <h1 className="text-xl font-semibold">{t("staff.title")}</h1>
      <ul className="flex flex-col gap-3">
        {members.map((m) => (
          <li key={m.membershipId} className="flex flex-wrap items-center justify-between gap-3 text-sm">
            <div>
              <div className="font-medium">
                {m.name}
                {m.disabledAt && <span className="ml-2 text-zinc-500">{t("staff.disabled")}</span>}
              </div>
              <div className="text-zinc-500">{m.email}</div>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {m.disabledAt ? null : <RoleForm membershipId={m.membershipId} role={m.role} roles={roles} />}
              {m.userId === ctx.userId || (m.role === "admin" && ctx.role !== "admin") ? null : (
                // Keyed on the state so the confirm step starts unarmed after every lock/unlock.
                <MemberLockForm
                  key={`${m.membershipId}:${m.disabledAt !== null}`}
                  membershipId={m.membershipId}
                  disabled={m.disabledAt !== null}
                />
              )}
            </div>
          </li>
        ))}
      </ul>
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{t("staff.invite")}</h2>
        <InviteForm roles={roles} mailOnly={publicSignup()} />
      </section>
    </div>
  );
}
