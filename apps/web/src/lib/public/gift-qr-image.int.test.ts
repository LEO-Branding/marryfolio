import { closeTestDb, testDb } from "@app/core/test";
import { qrSvgPath } from "@app/invitation-templates";
import { revokeGuest, saveContent, publish, unpublish } from "@app/module-wedding";
import { afterAll, describe, expect, it } from "vitest";
import { guestGiftQr } from "@/lib/gift-qr";
import { guestGiftQrResponse } from "./gift-qr-image";
import { publishGiftAccounts, publishedWedding } from "./test-fixtures";

const db = testDb();
afterAll(closeTestDb);

describe("guestGiftQrResponse", () => {
  it("serves the guest's VietQR (transfer note MUNGCUOI <code>) as a private SVG", async () => {
    const { admin, wedding, guest } = await publishedWedding(db);
    const { content } = await publishGiftAccounts(admin, wedding);
    const res = await guestGiftQrResponse(db, guest.token);
    expect(res.status).toBe(200);
    expect(Object.fromEntries(res.headers)).toMatchObject({
      "content-type": "image/svg+xml",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'",
      "x-robots-tag": "noindex",
    });
    const payload = guestGiftQr(content, guest);
    expect(payload).toContain(`MUNGCUOI ${guest.inviteCode}`);
    expect(await res.text()).toContain(`d="${qrSvgPath(payload)!.d}"`);
  });

  it("404 for an unknown or revoked token", async () => {
    const { admin, wedding, guest } = await publishedWedding(db);
    await publishGiftAccounts(admin, wedding);
    expect((await guestGiftQrResponse(db, "A".repeat(43))).status).toBe(404);
    await revokeGuest(admin, guest.id);
    expect((await guestGiftQrResponse(db, guest.token)).status).toBe(404);
  });

  it("404 when the wedding is not live", async () => {
    const { admin, wedding, guest } = await publishedWedding(db);
    await publishGiftAccounts(admin, wedding);
    await unpublish(admin);
    expect((await guestGiftQrResponse(db, guest.token)).status).toBe(404);
  });

  it("404 when the published gift section gives the guest no QR", async () => {
    const { admin, wedding, guest } = await publishedWedding(db);
    await saveContent(admin, { ...(wedding.content as Record<string, unknown>), gift: { enabled: false } });
    await publish(admin);
    const res = await guestGiftQrResponse(db, guest.token);
    expect(res.status).toBe(404);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});
