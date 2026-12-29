import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Locale } from "@app/shared/locale";
import { InviteForm } from "../app/(app)/settings/settings-forms";
import LoginPage from "../app/(auth)/login/page";
import { CompleteForm } from "../app/(auth)/signup/[token]/complete-form";
import NoAccessPage from "../app/no-access/page";
import { messagesFor } from "./i18n";

const request = vi.hoisted(() => ({ locale: "vi", formState: null as unknown }));
// A server render cannot submit, so a test hands the form the action result it renders.
vi.mock("@/lib/use-action-form", async (orig) => {
  const actual = await orig<typeof import("@/lib/use-action-form")>();
  return {
    useActionForm: (...args: Parameters<typeof actual.useActionForm>) => {
      const [state, props, pending] = actual.useActionForm(...args);
      return [request.formState ?? state, props, pending] as const;
    },
  };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/locale-switcher", () => ({ LocaleSwitcher: () => null }));
vi.mock("@/lib/auth-client", () => ({ signIn: {} }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next-intl/server", async () => {
  const { translatorFor } = await import("./i18n");
  return {
    getTranslations: async ({ namespace }: { namespace: Parameters<typeof translatorFor>[1] }) =>
      translatorFor(request.locale as Locale, namespace),
  };
});
vi.mock("@/lib/app-locale", () => ({ requestLocale: async () => request.locale }));
vi.mock("@/lib/server", () => ({ auth: { api: { getSession: async () => null } } }));
vi.mock("@/components/sign-out-button", () => ({ SignOutButton: () => null }));
// Server actions: the forms only hold a reference to them.
vi.mock("../app/(app)/settings/actions", () => {
  const action = async () => null;
  return { changeRoleAction: action, createInviteAction: action, setMemberDisabledAction: action };
});
vi.mock("../app/(auth)/signup/[token]/actions", () => ({ completeSignupAction: async () => null }));

afterEach(() => {
  vi.unstubAllEnvs();
  request.locale = "vi";
  request.formState = null;
});

const withMessages = (node: ReactNode) =>
  renderToStaticMarkup(
    <NextIntlClientProvider locale={request.locale} messages={messagesFor(request.locale as Locale)} timeZone="UTC">
      {node}
    </NextIntlClientProvider>,
  );

describe.each(["vi", "ja"])("in %s", (locale) => {
  it("links the terms and the privacy policy above the create button", () => {
    request.locale = locale;
    const html = withMessages(<CompleteForm token="t" country="vn" />);
    const button = html.indexOf("<button");
    for (const href of ['href="/terms"', 'href="/privacy"']) {
      expect(html.indexOf(href)).toBeGreaterThan(-1);
      expect(html.indexOf(href)).toBeLessThan(button);
    }
  });
});

describe("the invite button", () => {
  const render = (mailOnly: boolean) => withMessages(<InviteForm roles={[]} mailOnly={mailOnly} />);

  it("offers to send the invite when the link is only mailed", () => {
    expect(render(true)).toContain("Gửi lời mời</button>");
    expect(render(true)).not.toContain("Tạo link mời");
  });

  it("offers to create a link otherwise", () => {
    expect(render(false)).toContain("Tạo link mời</button>");
  });
});

describe("the invite notice", () => {
  const render = (noticeTone?: "warning" | "destructive") => {
    request.formState = { ok: true, message: "", notice: "NOTICE", ...(noticeTone ? { noticeTone } : {}) };
    return /<p role="status" class="([^"]*)">NOTICE/.exec(withMessages(<InviteForm roles={[]} mailOnly />))?.[1];
  };

  it("is coloured by what happened to the mail", () => {
    expect(render()).toContain("text-success");
    expect(render("warning")).toContain("text-warning");
    expect(render("destructive")).toContain("text-destructive");
  });
});

describe("the login page", () => {
  const render = () => withMessages(<LoginPage />);

  it("links sign-up only while it is on", () => {
    vi.stubEnv("APP_PUBLIC_SIGNUP", "1");
    expect(render()).toContain('href="/signup"');
    vi.stubEnv("APP_PUBLIC_SIGNUP", "");
    expect(render()).toContain('href="/forgot-password"');
    expect(render()).not.toContain('href="/signup"');
  });
});

describe("/no-access", () => {
  const render = async () => renderToStaticMarkup(await NoAccessPage());

  it("names a suspension and links the contact page while public sign-up is on", async () => {
    vi.stubEnv("APP_PUBLIC_SIGNUP", "1");
    const html = await render();
    expect(html).toContain("tạm ngưng");
    expect(html).toContain('href="/legal"');
    expect(html).not.toContain("liên kết mời");
  });

  it("is unchanged while it is off", async () => {
    vi.stubEnv("APP_PUBLIC_SIGNUP", "");
    const html = await render();
    expect(html).toContain("Hãy nhờ quản trị viên gửi cho bạn một liên kết mời.");
    expect(html).not.toContain('href="/legal"');
  });
});
