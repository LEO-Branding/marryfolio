import { getTranslations } from "next-intl/server";
import { asPlatformActor, findUsers } from "@app/core";
import { requirePlatformAdmin } from "@/lib/admin-guard";
import { requestLocale } from "@/lib/app-locale";
import { db } from "@/lib/server";
import { BanForm } from "../platform-forms";

export const dynamic = "force-dynamic";

export default async function PlatformUsersPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  const { userId } = await requirePlatformAdmin();
  const actor = await asPlatformActor(db, userId);
  const t = await getTranslations({ locale: await requestLocale(), namespace: "platform" });
  const { q: rawQ } = await searchParams;
  const q = (Array.isArray(rawQ) ? rawQ[0] : rawQ)?.trim() ?? "";
  // No query, no listing: the page is a lookup tool, not a user directory.
  const users = q ? await findUsers(actor, q) : [];

  return (
    <div className="flex flex-col gap-4">
      <h2 className="text-lg font-semibold">{t("users.title")}</h2>
      <form className="flex gap-2" action="/platform/users">
        <input
          name="q"
          defaultValue={q}
          placeholder={t("users.searchByEmail")}
          aria-label={t("users.searchByEmail")}
          className="rounded border p-2 text-sm"
        />
        <button className="rounded border px-3 py-2 text-sm">{t("users.search")}</button>
      </form>
      {q && users.length === 0 && <p className="text-sm text-zinc-500">{t("users.noResults")}</p>}
      <ul className="flex flex-col gap-4">
        {users.map((u) => (
          <li key={u.id} className="flex flex-wrap justify-between gap-4 border-b pb-4 text-sm">
            <div className="flex flex-col gap-1">
              <div className="font-medium">
                {u.name}
                {u.role === "admin" && <span className="ml-2 text-zinc-500">{t("users.platformAdmin")}</span>}
                {u.banned && <span className="ml-2 text-destructive">{t("users.banned")}</span>}
              </div>
              <div className="text-zinc-500">{u.email}</div>
              {u.memberships.length === 0 ? (
                <div className="text-zinc-500">{t("users.noMemberships")}</div>
              ) : (
                <ul className="list-disc pl-5">
                  {u.memberships.map((m) => (
                    <li key={`${m.tenantName}:${m.role}`}>
                      {m.tenantName} — {m.role}
                      {m.disabled && <span className="ml-1 text-zinc-500">{t("users.membershipDisabled")}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {u.id === userId ? null : <BanForm userId={u.id} banned={u.banned} />}
          </li>
        ))}
      </ul>
    </div>
  );
}
