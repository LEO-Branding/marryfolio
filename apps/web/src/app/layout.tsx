import type { Metadata } from "next";
import { Be_Vietnam_Pro, Playfair_Display } from "next/font/google";
import { cookies } from "next/headers";
import { NextIntlClientProvider } from "next-intl";
import { getLocale } from "next-intl/server";
import { appName, appSubtitle } from "@app/app-config";
import JapaneseFontsLoader from "./japanese-fonts-loader";
import { THEME_COOKIE, parseTheme } from "@/lib/theme";
import "./globals.css";

const beVietnam = Be_Vietnam_Pro({
  weight: ["400", "500", "600"],
  subsets: ["latin", "latin-ext", "vietnamese"],
  variable: "--font-be-vietnam",
  display: "swap",
});

const playfair = Playfair_Display({
  weight: ["500", "600"],
  subsets: ["latin", "latin-ext", "vietnamese"],
  variable: "--font-playfair",
  display: "swap",
});

const fontVars = [beVietnam, playfair].map((f) => f.variable).join(" ");

export const metadata: Metadata = {
  title: appName,
  description: `${appName} – ${appSubtitle}`,
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const locale = await getLocale();
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);
  return (
    <html
      lang={locale}
      className={[fontVars, theme === "dark" ? "dark" : "", "h-full antialiased"]
        .filter(Boolean)
        .join(" ")}
    >
      <body className="min-h-full flex flex-col">
        {locale === "ja" ? <JapaneseFontsLoader /> : null}
        <NextIntlClientProvider>{children}</NextIntlClientProvider>
      </body>
    </html>
  );
}
