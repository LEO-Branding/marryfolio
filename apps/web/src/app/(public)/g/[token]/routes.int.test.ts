import { closeTestDb, testDb } from "@app/core/test";
import { qrSvgPath } from "@app/invitation-templates";
import { afterAll, describe, expect, it, vi } from "vitest";

// The routes run as a copy that sets no edition runs them; the provider is the one they import.
vi.hoisted(() => {
  delete process.env.APP_EDITION;
});
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server", async () => {
  const { testDb } = await import("@app/core/test");
  const { BASE_URL } = await import("@/lib/public/test-fixtures");
  return { db: testDb(), env: { BETTER_AUTH_URL: BASE_URL }, logger: { error: vi.fn(), warn: vi.fn() } };
});

import { guestGiftQr } from "@/lib/gift-qr";
import { BASE_URL, publishGiftAccounts, publishedWedding } from "@/lib/public/test-fixtures";
import { GET as getGiftQr } from "./gift-qr/route";
import { GET as getPage } from "./route";

const db = testDb();
afterAll(closeTestDb);

async function published() {
  const fx = await publishedWedding(db);
  const { content } = await publishGiftAccounts(fx.admin, fx.wedding);
  return { guest: fx.guest, content };
}

const request = (path: string) => [new Request(`${BASE_URL}${path}`)] as const;
const params = (token: string) => ({ params: Promise.resolve({ token }) });

describe("GET /g/[token] as wired", () => {
  it("points the invitation at the guest's own gift QR", async () => {
    const { guest } = await published();
    const res = await getPage(...request(`/g/${guest.token}`), params(guest.token));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain(`src="${BASE_URL}/g/${guest.token}/gift-qr"`);
  });
});

describe("GET /g/[token]/gift-qr as wired", () => {
  it("serves the guest's own gift QR", async () => {
    const { guest, content } = await published();
    const res = await getGiftQr(...request(`/g/${guest.token}/gift-qr`), params(guest.token));
    expect(res.status).toBe(200);
    const payload = guestGiftQr(content, guest);
    expect(payload).toContain(`MUNGCUOI ${guest.inviteCode}`);
    expect(await res.text()).toContain(`d="${qrSvgPath(payload)!.d}"`);
  });
});
