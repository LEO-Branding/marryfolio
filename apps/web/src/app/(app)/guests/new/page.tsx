import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/patterns/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { Forbidden } from "@/components/forbidden";
import { appLocale } from "@/lib/app-locale";
import { getContext } from "@/lib/context";
import { loadFormContext } from "../form-context";
import { GuestForm } from "../guest-forms";

export default async function NewGuestPage() {
  const ctx = await getContext();
  if (!ctx.policy.can(ctx.role, "guests.write")) return <Forbidden />;
  const t = await getTranslations({ locale: await appLocale(), namespace: "guests" });
  const { wedding, events, sides, defaultLocale } = await loadFormContext(ctx);
  return (
    <div className="flex flex-col gap-4">
      <Link href="/guests" className="text-sm text-muted-foreground hover:underline">
        {t("back")}
      </Link>
      <PageHeader title={t("form.newHeading")} />
      {wedding ? (
        <Card>
          <CardContent>
            <GuestForm
              guest={{
                id: "",
                displayName: "",
                furigana: "",
                honorific: "",
                greetingOverride: "",
                side: "both",
                groupLabel: "",
                partyCap: 1,
                locale: "",
                eventIds: events.filter((e) => e.defaultInvited).map((e) => e.id),
              }}
              events={events}
              sides={sides}
              defaultLocale={defaultLocale}
              market={wedding.market}
            />
          </CardContent>
        </Card>
      ) : (
        <p className="text-sm">
          {t("needWedding")}{" "}
          <Link href="/wedding/setup" className="text-primary underline underline-offset-4">
            {t("createWedding")}
          </Link>
        </p>
      )}
    </div>
  );
}
