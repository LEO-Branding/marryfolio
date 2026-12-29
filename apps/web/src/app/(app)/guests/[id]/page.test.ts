import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ ctx: undefined as unknown }));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: "vi" }) }) }));
vi.mock("next/navigation", () => ({ notFound: vi.fn() }));
vi.mock("@/lib/context", () => ({ getContext: async () => state.ctx }));
vi.mock("@/lib/server", () => ({ env: { BETTER_AUTH_URL: "https://thiep.example.test" }, db: {}, logger: { error: vi.fn() } }));
vi.mock("next-intl/server", async () => {
  const { translatorFor } = await import("@/lib/i18n");
  return { getTranslations: async ({ namespace }: { namespace: "guests" }) => translatorFor("vi", namespace) };
});

import { policy } from "@app/app-config";
import type { Entitlements, TenantContext } from "@app/core";
import { closeTestDb, makeTenantCtx, testDb } from "@app/core/test";
import { createGuest, createWedding, saveContent, setTemplate, upsertEvent } from "@app/module-wedding";
import { dump, elements } from "@/lib/test-tree";
import GuestPage from "./page";

const db = testDb();
const NOTICE = "Tính năng này thuộc gói Pro.";
const NO_QR = "để hiện mã QR";

afterAll(closeTestDb);

/** A workspace with one guest; `payable` gives the gift section an account the guest's QR can pay to. */
async function workspace(payable: boolean) {
  const admin: TenantContext = await makeTenantCtx(db, policy, "admin");
  await createWedding(admin, { market: "vn", slug: `w-${admin.tenantId.slice(0, 8)}`, title: "Đám cưới" });
  const { content } = (await setTemplate(admin, "vn-lich-son")) as { content: Record<string, unknown> };
  const account = { label: "A", bankName: "Vietcombank", accountNumber: "0011001234567", accountName: "TEN THU" };
  await saveContent(admin, { ...content, gift: payable ? { enabled: true, accounts: [account] } : { enabled: false } });
  const event = await upsertEvent(admin, { kind: "vn_tiec_cuoi", startsAt: new Date("2027-05-01T10:00:00Z") });
  return { admin, guest: await createGuest(admin, { displayName: "Lan", eventIds: [event.id] }) };
}

async function render(admin: TenantContext, id: string, entitlements: Entitlements) {
  state.ctx = { ...admin, entitlements };
  return elements(await GuestPage({ params: Promise.resolve({ id }) }));
}

const hasImage = (all: Awaited<ReturnType<typeof render>>) => all.some((e) => e.props.role === "img");

describe("the guest card", () => {
  let paying: Awaited<ReturnType<typeof workspace>>;
  let plain: Awaited<ReturnType<typeof workspace>>;
  beforeAll(async () => {
    paying = await workspace(true);
    plain = await workspace(false);
  });

  it("shows the invite code and the QR with the feature", async () => {
    const all = await render(paying.admin, paying.guest.id, { has: async () => true });
    expect(dump(all)).toContain(paying.guest.inviteCode);
    expect(hasImage(all)).toBe(true);
    expect(dump(all)).not.toContain(NOTICE);
  });

  it("keeps the invite code and shows the notice instead of the QR without it", async () => {
    const all = await render(paying.admin, paying.guest.id, { has: async () => false });
    expect(dump(all)).toContain(paying.guest.inviteCode);
    expect(dump(all)).toContain(NOTICE);
    expect(hasImage(all)).toBe(false);
  });

  it("keeps the no-QR text for a guest who has no QR either way", async () => {
    const all = await render(plain.admin, plain.guest.id, { has: async () => false });
    expect(dump(all)).toContain(NO_QR);
    expect(dump(all)).not.toContain(NOTICE);
  });

  it("is an error, not a refusal, when the plan lookup fails", async () => {
    await expect(render(paying.admin, paying.guest.id, { has: async () => Promise.reject(new Error("plan db down")) })).rejects.toThrow(
      "plan db down",
    );
  });
});
