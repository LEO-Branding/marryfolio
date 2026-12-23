import { headers } from "next/headers";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { peekInvite } from "@app/core";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { SignOutButton } from "@/components/sign-out-button";
import { requestLocale } from "@/lib/app-locale";
import { inviteSignOutTarget, inviteViewState } from "@/lib/invite-view";
import { errorMessage } from "@/lib/errors";
import { auth, db } from "@/lib/server";
import { roleLabel } from "@/lib/staff-labels";
import { AcceptExistingInvite } from "./accept-existing";
import { InviteForm } from "./invite-form";

// The token is the credential for creating a new account. Joining with an existing account also needs
// that account's session, and the page never reveals whether the invited email has an account.
export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const locale = await requestLocale();
  const t = await getTranslations({ locale, namespace: "auth" });
  const b = (chunks: React.ReactNode) => <strong>{chunks}</strong>;
  let invite: Awaited<ReturnType<typeof peekInvite>> | null = null;
  let error: string | null = null;
  try {
    invite = await peekInvite(db, token);
  } catch (err) {
    error = errorMessage(err, locale);
  }
  const session = invite ? await auth.api.getSession({ headers: await headers() }) : null;
  const view = invite ? inviteViewState(session?.user.email ?? null, invite.email) : null;
  const loginHref = `/login?next=${encodeURIComponent(`/invite/${token}`)}`;

  return (
    <main className="flex flex-col gap-4">
      <div className="flex justify-end">
        <LocaleSwitcher />
      </div>
      <h1 className="font-display text-xl font-semibold text-foreground">{t("invite.title")}</h1>
      {invite ? (
        <>
          <p className="text-sm">
            {t.rich("invite.intro", {
              tenant: invite.tenantName,
              role: roleLabel(invite.role, locale),
              b,
            })}
          </p>
          <p className="text-sm">{t.rich("invite.email", { email: invite.email, b })}</p>
          {view === "match" ? (
            <AcceptExistingInvite token={token} />
          ) : view === "wrongAccount" && session ? (
            <div className="flex flex-col gap-3">
              <p role="alert" className="text-sm">
                {t.rich("invite.wrongAccount", { email: invite.email, current: session.user.email, b })}
              </p>
              <SignOutButton redirectTo={inviteSignOutTarget(token)} />
            </div>
          ) : (
            <>
              <p className="text-sm">{t("invite.noAccount")}</p>
              <InviteForm token={token} />
              <p className="text-sm">
                {t.rich("invite.loginHint", { email: invite.email, b })}{" "}
                <Link href={loginHref} className="text-primary underline">
                  {t("invite.login")}
                </Link>
              </p>
            </>
          )}
        </>
      ) : (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </main>
  );
}
