import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { auth } from "@/lib/server";
import { appLocale } from "@/lib/app-locale";
import { roleLabel } from "@/lib/staff-labels";
import { getContext } from "@/lib/context";
import { formatDateIn } from "@/lib/format";
import { SignOutButton } from "@/components/sign-out-button";

export default async function ProfilePage() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/login");
  const { user } = session;
  // The tenant role, not better-auth user.role (that one only marks platform admins).
  const { role, timezone } = await getContext();
  const locale = await appLocale();
  const t = await getTranslations({ locale, namespace: "auth" });

  return (
    <div className="flex max-w-lg flex-col gap-4">
      <h1 className="text-xl font-semibold">{t("shell.profile")}</h1>
      <dl className="flex flex-col gap-3 rounded border border-zinc-200 p-4 text-sm dark:border-zinc-800">
        <div className="flex justify-between gap-4">
          <dt className="text-zinc-500 dark:text-zinc-400">{t("profile.name")}</dt>
          <dd className="font-medium">{user.name}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="text-zinc-500 dark:text-zinc-400">{t("profile.email")}</dt>
          <dd className="font-medium">{user.email}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="text-zinc-500 dark:text-zinc-400">{t("profile.role")}</dt>
          <dd>
            <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-xs font-medium dark:bg-zinc-800">
              {roleLabel(role, locale)}
            </span>
          </dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="text-zinc-500 dark:text-zinc-400">{t("profile.createdAt")}</dt>
          <dd className="font-medium">
            {formatDateIn(new Date(user.createdAt), timezone)}
          </dd>
        </div>
      </dl>
      <div>
        <SignOutButton />
      </div>
    </div>
  );
}
