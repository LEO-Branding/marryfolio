import type { Entitlements } from "@app/core";
import { closeTestDb, testDb } from "@app/core/test";
import { qrSvgPath } from "@app/invitation-templates";
import { createGuest, revokeGuest, saveContent, publish, unpublish } from "@app/module-wedding";
import { giftQrPayloadWithoutCode } from "@app/module-wedding/vietqr";
import { afterAll, describe, expect, it, vi } from "vitest";
import { guestGiftQr } from "@/lib/gift-qr";
import { giftQrSvg, guestGiftQrResponse, sharedGiftQrResponse } from "./gift-qr-image";
import { publishGiftAccounts, publishedWedding } from "./test-fixtures";

const log = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("@app/shared/logger", () => ({ createLogger: () => log }));

const db = testDb();
afterAll(closeTestDb);

const PRO: Entitlements = { has: async () => true };
const FREE: Entitlements = { has: async () => false };
const BROKEN: Entitlements = { has: async () => Promise.reject(new Error("plan db down")) };
const PLANS: [string, Entitlements][] = [["with the feature", PRO], ["without it", FREE], ["when the plan lookup fails", BROKEN]];

describe("guestGiftQrResponse without gifts.guestQr", () => {
  it.each(PLANS.slice(1))("%s serves the picked account's QR with the shared note, even over an uploaded image", async (_name, entitlements) => {
    const { admin, wedding, party } = await publishedWedding(db);
    const { content } = await publishGiftAccounts(admin, wedding);
    const bride = await createGuest(admin, { displayName: "Mai", side: "bride", eventIds: [party.id] });
    const res = await guestGiftQrResponse(db, bride.token, entitlements);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("content-type")).toBe("image/svg+xml");
    const svg = await res.text();
    expect(svg).toBe(giftQrSvg(giftQrPayloadWithoutCode({ content, guest: { inviteCode: bride.inviteCode, side: "bride" } })!));
    expect(svg).not.toBe(await (await guestGiftQrResponse(db, bride.token, PRO)).text());
  });

  it("the shared image the page points at answers 200", async () => {
    const { admin, wedding } = await publishedWedding(db);
    await saveContent(admin, {
      ...(wedding.content as Record<string, unknown>),
      gift: { enabled: true, accounts: [{ label: "A", bankName: "Vietcombank", accountNumber: "0011001234567", accountName: "TEN THU" }] },
    });
    await publish(admin);
    expect((await sharedGiftQrResponse(db, wedding.slug, "0")).status).toBe(200);
  });

  it.each(PLANS)("%s stays 404 for an unknown token, a wedding that is not live and one with no payable account", async (_name, entitlements) => {
    const { admin, wedding, guest } = await publishedWedding(db);
    await publishGiftAccounts(admin, wedding);
    const has = vi.fn(entitlements.has);
    expect((await guestGiftQrResponse(db, "A".repeat(43), { has })).status).toBe(404);
    expect(has).not.toHaveBeenCalled();
    await unpublish(admin);
    expect((await guestGiftQrResponse(db, guest.token, entitlements)).status).toBe(404);
    await saveContent(admin, {
      ...(wedding.content as Record<string, unknown>),
      gift: { enabled: true, accounts: [{ label: "A", bankName: "Nowhere Bank", accountNumber: "1", accountName: "TEN THU" }] },
    });
    await publish(admin);
    expect((await guestGiftQrResponse(db, guest.token, entitlements)).status).toBe(404);
  });
});

describe("guestGiftQrResponse", () => {
  it("serves the guest's VietQR (transfer note MUNGCUOI <code>) as a private SVG", async () => {
    const { admin, wedding, guest } = await publishedWedding(db);
    const { content } = await publishGiftAccounts(admin, wedding);
    const res = await guestGiftQrResponse(db, guest.token, PRO);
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
    expect((await guestGiftQrResponse(db, "A".repeat(43), PRO)).status).toBe(404);
    await revokeGuest(admin, guest.id);
    expect((await guestGiftQrResponse(db, guest.token, PRO)).status).toBe(404);
  });

  it("404 when the wedding is not live", async () => {
    const { admin, wedding, guest } = await publishedWedding(db);
    await publishGiftAccounts(admin, wedding);
    await unpublish(admin);
    expect((await guestGiftQrResponse(db, guest.token, PRO)).status).toBe(404);
  });

  it("404 when the published gift section gives the guest no QR", async () => {
    const { admin, wedding, guest } = await publishedWedding(db);
    await saveContent(admin, { ...(wedding.content as Record<string, unknown>), gift: { enabled: false } });
    await publish(admin);
    const res = await guestGiftQrResponse(db, guest.token, PRO);
    expect(res.status).toBe(404);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});
