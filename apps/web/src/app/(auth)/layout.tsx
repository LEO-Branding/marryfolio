import { getTranslations } from "next-intl/server";
import { appName, sourceUrl } from "@app/app-config";
import { LegalLinks } from "@/components/legal-links";
import { SourceLink } from "@/components/source-link";
import { Card, CardContent } from "@/components/ui/card";
import { publicSignup } from "@/lib/signup-config";

// Pure CSS backdrop (no image request): two soft accent-decor glows over the page background.
const backdrop = {
  backgroundImage:
    "radial-gradient(circle at 15% 10%, color-mix(in oklch, var(--accent-decor) 14%, transparent), transparent 45%), radial-gradient(circle at 85% 90%, color-mix(in oklch, var(--accent-decor) 10%, transparent), transparent 45%)",
};

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  const tc = await getTranslations("common");
  const legal = publicSignup() ? await getTranslations("legal.links") : null;
  return (
    <div className="grid min-h-screen place-items-center bg-background p-4" style={backdrop}>
      <div className="flex w-full max-w-sm flex-col gap-6">
        <p className="text-center font-display text-2xl font-semibold text-foreground">{appName}</p>
        <Card>
          <CardContent>{children}</CardContent>
        </Card>
        {legal && (
          <LegalLinks
            labels={{ nav: legal("nav"), terms: legal("terms"), privacy: legal("privacy"), operator: legal("operator") }}
          />
        )}
        <SourceLink url={sourceUrl} label={tc("sourceCode")} className="self-center py-2" />
      </div>
    </div>
  );
}
