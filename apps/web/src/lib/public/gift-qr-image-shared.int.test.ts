import { eq, schema } from "@app/db";
import { closeTestDb, testDb } from "@app/core/test";
import { qrSvgPath } from "@app/invitation-templates";
import { publish, saveContent, unpublish } from "@app/module-wedding";
import { sharedGiftQrPayload } from "@app/module-wedding/vietqr";
import { afterAll, describe, expect, it } from "vitest";
import { sharedGiftQrResponse } from "./gift-qr-image";
import { publishGiftAccounts, publishedWedding } from "./test-fixtures";

const db = testDb();
afterAll(closeTestDb);

const bank = { label: "Tài khoản", bankName: "Vietcombank", accountNumber: "0011001234567", accountName: "TEN THU" };

/** Publishes account 0 without an uploaded QR, account 1 with one, account 2 with an unknown bank. */
async function publishMixed() {
  const fx = await publishedWedding(db);
  await saveContent(fx.admin, {
    ...(fx.wedding.content as Record<string, unknown>),
    gift: { enabled: true, accounts: [bank, { ...bank, qr: { fileId: fx.imageId } }, { ...bank, bankName: "Nowhere Bank" }] },
  });
  const published = await publish(fx.admin);
  return { ...fx, content: published.publishedContent };
}

describe("sharedGiftQrResponse", () => {
  it("serves the account's VietQR with the couple's note as a private SVG", async () => {
    const { wedding, content } = await publishMixed();
    const res = await sharedGiftQrResponse(db, wedding.slug, "0");
    expect(res.status).toBe(200);
    expect(Object.fromEntries(res.headers)).toMatchObject({
      "content-type": "image/svg+xml",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'",
      "x-robots-tag": "noindex",
    });
    const payload = sharedGiftQrPayload(content, 0)!;
    expect(payload).toContain("970436");
    expect(payload).toContain("MUNGCUOI KHOATHU");
    expect(await res.text()).toContain(`d="${qrSvgPath(payload)!.d}"`);
  });

  it("404 for an uploaded image, an unresolvable bank, an out-of-range or malformed index, or an unknown slug", async () => {
    const { wedding } = await publishMixed();
    for (const index of ["1", "2", "3", "-1", "1.5", "x", "", "0000", "00", "007", "01"]) {
      expect((await sharedGiftQrResponse(db, wedding.slug, index)).status, index).toBe(404);
    }
    expect((await sharedGiftQrResponse(db, "no-such-wedding", "0")).status).toBe(404);
  });

  it("404 when the published template id is unknown", async () => {
    const { wedding } = await publishMixed();
    await db.update(schema.weddings).set({ publishedTemplateId: "no-such-template" }).where(eq(schema.weddings.id, wedding.id));
    expect((await sharedGiftQrResponse(db, wedding.slug, "0")).status).toBe(404);
  });

  it("404 when the wedding is not live", async () => {
    const { admin, wedding } = await publishMixed();
    await unpublish(admin);
    expect((await sharedGiftQrResponse(db, wedding.slug, "0")).status).toBe(404);
  });

  it("404 when the published gift section is off", async () => {
    const { admin, wedding } = await publishedWedding(db);
    await saveContent(admin, { ...(wedding.content as Record<string, unknown>), gift: { enabled: false } });
    await publish(admin);
    expect((await sharedGiftQrResponse(db, wedding.slug, "0")).status).toBe(404);
  });

  it("an account that has an uploaded image in the fixture never yields a code", async () => {
    const { admin, wedding } = await publishedWedding(db);
    await publishGiftAccounts(admin, wedding);
    expect((await sharedGiftQrResponse(db, wedding.slug, "0")).status).toBe(404);
    expect((await sharedGiftQrResponse(db, wedding.slug, "1")).status).toBe(404);
  });
});
