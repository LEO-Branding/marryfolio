import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ ctx: undefined as unknown }));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: "vi" }) }) }));
vi.mock("next/navigation", () => ({ notFound: vi.fn() }));
vi.mock("@/lib/context", () => ({ getContext: async () => state.ctx }));
vi.mock("next-intl/server", async () => {
  const { translatorFor } = await import("@/lib/i18n");
  return { getTranslations: async ({ namespace }: { namespace: "print" }) => translatorFor("vi", namespace) };
});

import { policy } from "@app/app-config";
import type { TenantContext } from "@app/core";
import { closeTestDb, makeTenantCtx, testDb } from "@app/core/test";
import { createGuest, createWedding, publish, setTemplate, upsertEvent } from "@app/module-wedding";
import { PageHeader } from "@/components/patterns/page-header";
import { dump, elements, has, hrefs } from "@/lib/test-tree";
import PrintPage from "./page";
import { PrintFrame } from "./print-frame";

const db = testDb();
let admin: TenantContext;
let guestId: string;

const NOTICE = "Tính năng này thuộc gói Pro.";

beforeAll(async () => {
  admin = await makeTenantCtx(db, policy, "admin");
  const slug = `w-${admin.tenantId.slice(0, 8)}`;
  await createWedding(admin, { market: "vn", slug, title: "Đám cưới" });
  const event = await upsertEvent(admin, { kind: "vn_tiec_cuoi", startsAt: new Date("2027-05-01T10:00:00Z") });
  await setTemplate(admin, "vn-lich-son");
  await publish(admin);
  guestId = (await createGuest(admin, { displayName: "Lan", eventIds: [event.id] })).id;
});
afterAll(closeTestDb);

async function render(pro: boolean, params: Record<string, string>) {
  state.ctx = { ...admin, entitlements: { has: async () => pro } };
  return elements(await PrintPage({ searchParams: Promise.resolve(params) }));
}

describe.each([
  ["the list", () => ({})],
  ["one guest", () => ({ guest: guestId })],
])("/guests/print for %s", (_name, params) => {
  it("shows the print frame with the feature", async () => {
    const all = await render(true, params());
    expect(has(all, PrintFrame)).toBe(true);
    expect(dump(all)).not.toContain(NOTICE);
  });

  it("shows the notice under the heading, and no frame, without it", async () => {
    const all = await render(false, params());
    expect(dump(all)).toContain(NOTICE);
    expect(has(all, PrintFrame)).toBe(false);
    expect(has(all, "iframe")).toBe(false);
    expect(has(all, PageHeader)).toBe(true);
    expect(hrefs(all)).toContain("/guests");
  });
});
