import { randomUUID } from "node:crypto";
import Link from "next/link";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ ctx: undefined as unknown }));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: "vi" }) }) }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), notFound: vi.fn(), useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/server", () => ({ db: {}, env: { BETTER_AUTH_URL: "http://localhost:3000" }, logger: { error: vi.fn() } }));
vi.mock("@/lib/admin-guard", () => ({ requirePlatformAdmin: vi.fn() }));
vi.mock("@/lib/context", () => ({ getContext: async () => state.ctx }));
vi.mock("@/lib/api-context", () => ({ apiContext: async () => state.ctx }));
vi.mock("@/lib/plan", () => {
  const planLink = (ctx: { role: string; policy: { can: (role: string, action: string) => boolean } }) =>
    ctx.policy.can(ctx.role, "settings.manage") ? "/plan-here" : null;
  return { planLink, upgradeHref: () => "/plan-here" };
});
vi.mock("next-intl/server", async () => {
  const { translatorFor } = await import("@/lib/i18n");
  return { getTranslations: async ({ namespace }: { namespace: "guests" }) => translatorFor("vi", namespace) };
});

import { policy } from "@app/app-config";
import type { TenantContext } from "@app/core";
import { closeTestDb, makeTenantCtx, testDb } from "@app/core/test";
import { createWedding } from "@app/module-wedding";
import { GET } from "@/app/api/exports/[id]/route";
import { dump, elements, hrefs, type Element } from "@/lib/test-tree";
import BudgetPage from "./budget/page";
import GiftsPage from "./gifts/page";
import GuestsPage from "./guests/page";
import RsvpPage from "./rsvp/page";
import SchedulePage from "./schedule/page";

const db = testDb();
let admin: TenantContext;
let member: TenantContext;

beforeAll(async () => {
  admin = await makeTenantCtx(db, policy, "admin");
  member = { ...admin, role: "member" };
  await createWedding(admin, { market: "vn", slug: `w-${randomUUID().slice(0, 8)}`, title: "Đám cưới" });
});
afterAll(closeTestDb);

const as = (ctx: TenantContext, pro: boolean) => {
  state.ctx = { ...ctx, entitlements: { has: async () => pro } };
};
const none = { searchParams: Promise.resolve({}) };
const PAGES: [string, () => Promise<unknown>, string[]][] = [
  ["/budget", () => BudgetPage(), ["budget.all"]],
  ["/schedule", () => SchedulePage(none), ["schedule.all"]],
  ["/rsvp", () => RsvpPage(), ["rsvp.all"]],
  ["/guests", () => GuestsPage(none), ["guests.all"]],
  ["/gifts", () => GiftsPage(none), ["gifts.all", "gifts.ledger"]],
];

const csv = (id: string) => `/api/exports/${id}?format=csv`;
const xlsx = (id: string) => `/api/exports/${id}?format=xlsx`;
const download = async (href: string) => {
  const id = new URL(href, "http://localhost").pathname.split("/").pop()!;
  return GET(new Request(`http://localhost${href}`), { params: Promise.resolve({ id }) });
};
/** The "Excel (Pro)" entries, which lead to the plan page as app links and not as downloads. */
const upgrades = (all: Element[]) => all.filter((e) => e.type === Link && e.props.href === "/plan-here");

describe.each(PAGES)("%s", (_path, page, ids) => {
  it("downloads XLSX with the feature", async () => {
    as(admin, true);
    const all = await elements(await page());
    for (const id of ids) expect(hrefs(all)).toContain(xlsx(id));
    expect(dump(all)).not.toContain("Excel (Pro)");
    expect(dump(all)).not.toContain("/plan-here");
  });

  it.each(["admin", "member"])("gives a %s a CSV that works without the feature", async (role) => {
    as(role === "admin" ? admin : member, false);
    const all = await elements(await page());
    for (const id of ids) {
      expect(hrefs(all)).toContain(csv(id));
      expect(hrefs(all)).not.toContain(xlsx(id));
      expect((await download(csv(id))).status).toBe(200);
      const refused = await download(xlsx(id));
      expect(refused.status).toBe(403);
      expect(await refused.json()).toEqual({ error: "feature_not_in_plan" });
    }
  });

  it("offers Excel (Pro) only to who the plan page lets in", async () => {
    as(admin, false);
    const all = await elements(await page());
    expect(upgrades(all).map((e) => e.props.children)).toContain("Excel (Pro)");
    expect(upgrades(all).filter((e) => e.props.children === "Excel (Pro)")).toHaveLength(1);

    as(member, false);
    expect(dump(await elements(await page()))).not.toContain("Excel (Pro)");
  });
});
