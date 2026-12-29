import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Locale } from "@app/shared/locale";
import LegalPage from "../app/(legal)/legal/page";
import PrivacyPage from "../app/(legal)/privacy/page";
import TermsPage from "../app/(legal)/terms/page";
import AuthLayout from "../app/(auth)/layout";

const request = vi.hoisted(() => ({ locale: "vi" }));
vi.mock("next-intl/server", async () => {
  const { translatorFor } = await import("./i18n");
  return {
    getLocale: async () => request.locale,
    getTranslations: async (namespace: Parameters<typeof translatorFor>[1]) =>
      translatorFor(request.locale as Locale, namespace),
  };
});

const env = {
  DATABASE_URL: "postgresql://app:pw@localhost:5432/example",
  BETTER_AUTH_SECRET: "x".repeat(32),
  BETTER_AUTH_URL: "http://localhost:3000",
  APP_DEMO_DEPLOYMENT: "",
  APP_PUBLIC_SIGNUP: "1",
  LEGAL_SELLER_NAME: "Example Operator",
  LEGAL_SELLER_ADDRESS: "1 Example Street",
  LEGAL_SELLER_EMAIL: "contact@example.test",
  LEGAL_SELLER_PHONE: "",
  LEGAL_EFFECTIVE_DATE: "2026-01-31",
  APP_MAIL_DOMAIN: "mail.example.test",
  APP_MAIL_DRY_RUN: "1",
};

const pages = { "/terms": TermsPage, "/privacy": PrivacyPage, "/legal": LegalPage };
const render = async (page: () => Promise<ReactNode>) => renderToStaticMarkup(await page());

beforeEach(() => {
  request.locale = "vi";
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
});
afterEach(() => vi.unstubAllEnvs());

describe.each(Object.entries(pages))("%s", (_path, page) => {
  it("is 404 while public sign-up is off", async () => {
    vi.stubEnv("APP_PUBLIC_SIGNUP", "");
    await expect(page()).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
  });

  it.each(["vi", "ja"])("shows the operator and the effective date in %s, without a phone line", async (locale) => {
    request.locale = locale;
    const html = await render(page);
    for (const value of ["Example Operator", "1 Example Street", "mailto:contact@example.test", "2026-01-31"]) {
      expect(html).toContain(value);
    }
    expect(html).not.toContain(locale === "vi" ? "Điện thoại</dt>" : "電話番号</dt>");
    expect(html.match(/<h1/g)).toHaveLength(1);
    // A missing message renders as its key.
    expect(html).not.toMatch(/(legal\.)?(terms|privacy|operator|details)\.(sections\.|title|intro|heading)/);
  });

  it("shows the phone when one is set", async () => {
    vi.stubEnv("LEGAL_SELLER_PHONE", "+00 000 000");
    const html = await render(page);
    expect(html).toContain("Điện thoại</dt>");
    expect(html).toContain("+00 000 000");
  });
});

describe("links from the sign-in pages", () => {
  const layout = () => AuthLayout({ children: null });

  it("lists the three legal pages while public sign-up is on", async () => {
    const html = await render(layout);
    for (const path of Object.keys(pages)) expect(html).toContain(`href="${path}"`);
  });

  it("lists none while it is off", async () => {
    vi.stubEnv("APP_PUBLIC_SIGNUP", "");
    const html = await render(layout);
    for (const path of Object.keys(pages)) expect(html).not.toContain(`href="${path}"`);
  });
});
