import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ locale: "vi", role: "admin", has: true, templateId: null as string | null, sold: true }));
const asked: string[] = [];

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: state.locale }) }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/server", () => ({ db: {}, env: {}, logger: { error: vi.fn() } }));
vi.mock("@/lib/admin-guard", () => ({ requirePlatformAdmin: vi.fn() }));
vi.mock("@/lib/api-context", () => ({ fileDeps: {} }));
vi.mock("next-intl/server", async () => {
  const { translatorFor } = await import("@/lib/i18n");
  return {
    getTranslations: async ({ locale, namespace }: { locale: "vi" | "ja"; namespace: "wedding" }) =>
      translatorFor(locale, namespace),
  };
});
vi.mock("@/lib/context", () => ({
  getContext: async () => ({
    role: state.role,
    policy,
    db: {},
    tenantId: "t1",
    entitlements: {
      has: async (_scope: unknown, feature: string) => {
        asked.push(feature);
        return state.has;
      },
    },
  }),
}));
vi.mock("@/lib/plan", () => ({
  planLink: () => (state.sold && state.role === "admin" ? "/plans" : null),
  upgradeHref: () => (state.sold ? "/plans" : null),
}));
vi.mock("@app/module-wedding", async (orig) => ({
  ...(await orig<object>()),
  getWedding: async () => ({ market: "vn", templateId: state.templateId }),
}));
// The tier is faked and one free template stays free, so this also runs in an edition without premium templates.
const PREMIUM = ["vn-sen-hong"];
vi.mock("@app/invitation-templates", async (orig) => {
  const real = await orig<typeof import("@app/invitation-templates")>();
  return {
    ...real,
    listTemplates: () =>
      real.listTemplates().map((t) => ({ ...t, tier: PREMIUM.includes(t.id) ? ("premium" as const) : ("free" as const) })),
  };
});

import { policy } from "@app/app-config";
import { listTemplates } from "@app/invitation-templates";
import { dump, elements, has, hrefs } from "@/lib/test-tree";
import { ChooseTemplateForm } from "../wedding-forms";
import WeddingTemplatePage from "./page";

const ASK = "Hãy nhờ quản trị viên nâng cấp.";
const UPGRADE = "Nâng cấp lên Pro";

async function cards() {
  const all = await elements(await WeddingTemplatePage());
  return Promise.all(
    all
      .filter((e) => e.type === "li")
      .map(async (li) => {
        const inside = await elements(li);
        const text = dump(inside);
        return {
          id: li.key!,
          pro: text.includes('"children":"Pro"'),
          choose: has(inside, ChooseTemplateForm),
          links: hrefs(inside),
          text,
        };
      }),
  );
}
const split = async () => {
  const all = await cards();
  const premium = all.filter((c) => PREMIUM.includes(c.id));
  const free = all.filter((c) => !PREMIUM.includes(c.id));
  expect(premium).toHaveLength(PREMIUM.length);
  expect(free.length).toBeGreaterThan(0);
  expect(all).toHaveLength(listTemplates().filter((t) => t.family === "vn").length);
  return { premium, free };
};

beforeEach(() => {
  Object.assign(state, { locale: "vi", role: "admin", has: true, templateId: null, sold: true });
  asked.length = 0;
});

describe("/wedding/template and the plan", () => {
  it("is unchanged with the feature", async () => {
    for (const card of await cards()) {
      expect(card).toMatchObject({ pro: false, choose: true, links: [] });
      expect(card.text).not.toContain(ASK);
    }
    expect(asked).toEqual(["wedding.premiumTemplates"]);
  });

  it("shows an admin without it the badge and the upgrade link in place of the choose button", async () => {
    state.has = false;
    const { premium, free } = await split();
    for (const card of premium) {
      expect(card).toMatchObject({ pro: true, choose: false, links: ["/plans"] });
      expect(card.text).toContain(UPGRADE);
      expect(card.text).not.toContain(ASK);
    }
    for (const card of free) expect(card).toMatchObject({ pro: false, choose: true, links: [] });
  });

  it("tells a member to ask an administrator, with no button and no link", async () => {
    state.has = false;
    state.role = "member";
    const { premium, free } = await split();
    for (const card of premium) {
      expect(card).toMatchObject({ pro: true, choose: false, links: [] });
      expect(card.text).toContain(ASK);
    }
    for (const card of free) expect(card).toMatchObject({ pro: false, choose: true });
  });

  it("speaks Japanese", async () => {
    state.has = false;
    state.locale = "ja";
    state.role = "member";
    const { premium } = await split();
    for (const card of premium) expect(card.text).toContain("管理者にアップグレードをご依頼ください。");
  });

  it("keeps the template in use marked as such, premium or not", async () => {
    state.has = false;
    state.templateId = PREMIUM[0]!;
    const current = (await cards()).find((c) => c.id === PREMIUM[0])!;
    expect(current).toMatchObject({ choose: false, links: [] });
    expect(current.text).toContain("Đang dùng");
    expect(current.text).not.toContain(ASK);
  });

  it("offers a viewer nothing to upgrade", async () => {
    state.has = false;
    state.role = "viewer";
    const { premium } = await split();
    for (const card of premium) {
      expect(card).toMatchObject({ pro: true, choose: false, links: [] });
      expect(card.text).not.toContain(ASK);
    }
  });

  it("names no administrator where nothing is sold", async () => {
    state.has = false;
    state.sold = false;
    state.role = "member";
    for (const card of await cards()) {
      expect(card.links).toEqual([]);
      expect(card.text).not.toContain(ASK);
    }
  });
});
