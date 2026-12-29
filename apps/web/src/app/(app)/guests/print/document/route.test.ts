import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ ctx: undefined as unknown }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/server", () => ({ env: { BETTER_AUTH_URL: "http://localhost:3000" }, logger: { error: vi.fn(), warn: vi.fn() } }));
vi.mock("@/lib/api-context", () => ({ apiContext: async () => state.ctx }));

import { policy } from "@app/app-config";
import type { TenantContext } from "@app/core";
import { closeTestDb, makeTenantCtx, testDb } from "@app/core/test";
import { eq, schema } from "@app/db";
import { createGuest, createWedding, publish, setTemplate, upsertEvent } from "@app/module-wedding";
import { GIFTS_GUEST_QR } from "@app/module-wedding/gifts";
import { GUESTS_PRINT_SETS } from "@app/module-wedding/print";
import { GET } from "./route";

const db = testDb();
let admin: TenantContext;
let guestId: string;

beforeAll(async () => {
  admin = await makeTenantCtx(db, policy, "admin");
  const slug = `w-${admin.tenantId.slice(0, 8)}`;
  await createWedding(admin, { market: "vn", slug, title: "Đám cưới" });
  const event = await upsertEvent(admin, { kind: "vn_tiec_cuoi", startsAt: new Date("2027-05-01T10:00:00Z") });
  await setTemplate(admin, "vn-lich-son");
  const wedding = await publish(admin);
  // The sample's accounts carry a placeholder image and no real bank, so no code would be generated for them.
  const content = wedding.publishedContent as Record<string, unknown>;
  const gift = { enabled: true, declined: false, accounts: [{ bankBin: "970436", accountNumber: "0123456789" }] };
  await db
    .update(schema.weddings)
    .set({ publishedContent: { ...content, gift } })
    .where(eq(schema.weddings.id, wedding.id));
  guestId = (await createGuest(admin, { displayName: "Lan", eventIds: [event.id] })).id;
});
afterAll(closeTestDb);

const withFeatures = (...features: string[]) => {
  state.ctx = { ...admin, entitlements: { has: async (_scope: unknown, id: string) => features.includes(id) } };
};
const get = (query: string) => GET(new Request(`http://localhost:3000/guests/print/document?${query}`));

describe("GET /guests/print/document", () => {
  it.each(["format=a5", "copy=shared", "guest"])("refuses %s without guests.printSets", async (query) => {
    withFeatures(GIFTS_GUEST_QR);
    const res = await get(query === "guest" ? `guest=${guestId}` : query);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "feature_not_in_plan" });
  });

  it("prints the guest's gift QR with gifts.guestQr", async () => {
    withFeatures(GUESTS_PRINT_SETS, GIFTS_GUEST_QR);
    const res = await get(`guest=${guestId}`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('class="qr qr-gift"');
  });

  it("prints the card without a gift QR when gifts.guestQr is missing", async () => {
    withFeatures(GUESTS_PRINT_SETS);
    const res = await get(`guest=${guestId}`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Lan");
    expect(html).not.toContain('class="qr qr-gift"');
  });
});
