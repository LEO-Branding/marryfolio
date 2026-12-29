import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { appName, sourceUrl } from "@app/app-config";
import { LegalLinks } from "@/components/legal-links";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { SkipLink } from "@/components/shell/skip-link";
import { SourceLink } from "@/components/source-link";
import { publicSignup } from "@/lib/signup-config";

export default async function LegalPagesLayout({ children }: { children: React.ReactNode }) {
  // With sign-up off every page here is a 404, which must not come with a menu of them.
  if (!publicSignup()) return children;
  const [t, tc] = await Promise.all([getTranslations("legal.links"), getTranslations("common")]);
  return (
    <div className="mx-auto flex min-h-screen w-full max-w-2xl flex-col gap-6 p-4">
      <SkipLink />
      <header className="flex items-center justify-between gap-2">
        <Link href="/login" className="font-display text-xl font-semibold">
          {appName}
        </Link>
        <LocaleSwitcher compact />
      </header>
      <main id="main" tabIndex={-1} className="flex-1">
        {children}
      </main>
      <footer className="flex flex-col items-center border-t border-border pt-2">
        <LegalLinks labels={{ nav: t("nav"), terms: t("terms"), privacy: t("privacy"), operator: t("operator") }} />
        <SourceLink url={sourceUrl} label={tc("sourceCode")} className="py-2" />
      </footer>
    </div>
  );
}
