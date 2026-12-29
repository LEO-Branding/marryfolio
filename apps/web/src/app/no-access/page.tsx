import { headers } from "next/headers";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { SignOutButton } from "@/components/sign-out-button";
import { requestLocale } from "@/lib/app-locale";
import { auth } from "@/lib/server";
import { publicSignup } from "@/lib/signup-config";

// Public path (proxy), so the session is read here: a platform admin without a membership lands on
// this page and needs the way into /platform.
export const dynamic = "force-dynamic";

export default async function NoAccessPage() {
  const session = await auth.api.getSession({ headers: await headers() });
  const isPlatformAdmin = session?.user.role === "admin" && !session.user.banned;
  const t = await getTranslations({ locale: await requestLocale(), namespace: "auth" });

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-sm flex-col justify-center gap-4 p-6">
      <h1 className="text-2xl font-semibold">{t("noAccess.title")}</h1>
      {publicSignup() ? (
        // A suspended workspace lands here too, and an invite would not help it.
        <>
          <p className="text-sm">{t("noAccess.bodyPublic")}</p>
          <Link href="/legal" className="text-sm underline">
            {t("noAccess.contact")}
          </Link>
        </>
      ) : (
        <p className="text-sm">{t("noAccess.body")}</p>
      )}
      {isPlatformAdmin && (
        <Link href="/platform" className="text-sm underline">
          {t("noAccess.platform")}
        </Link>
      )}
      <SignOutButton />
    </main>
  );
}
