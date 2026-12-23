import { describe, expect, it, vi } from "vitest";
import { giftQrPayload, guestGiftQr, withGuestGiftQrImage, withSharedGiftQrImages } from "./gift-qr";

describe("guestGiftQr", () => {
  it("passes the content and the guest's code and side, and returns the payload", () => {
    const fn = vi.fn(() => "000201");
    const content = { gift: { enabled: true } };
    expect(guestGiftQr(content, { inviteCode: "K7M4Q", side: "bride" }, fn)).toBe("000201");
    expect(fn).toHaveBeenCalledWith({ content, guest: { inviteCode: "K7M4Q", side: "bride" } });
  });

  it("maps no payload to an empty string", () => {
    expect(guestGiftQr({}, { inviteCode: null, side: "groom" }, () => null)).toBe("");
  });

  it("gives no gift QR when the content has no gift", () => {
    expect(giftQrPayload({ content: {}, guest: { inviteCode: "K7M4Q", side: "both" } })).toBeNull();
  });

  const gift = { enabled: true, accounts: [{ bankName: "Vietcombank", accountNumber: "0011001234567" }] };

  it("builds a VietQR payload for an enabled gift, a Vietcombank account and a guest with a code", () => {
    const qr = guestGiftQr({ gift }, { inviteCode: "K7M4Q", side: "groom" });
    expect(qr.startsWith("000201")).toBe(true);
    expect(qr).toContain("MUNGCUOI K7M4Q");
  });

  it("is empty when the gift is disabled", () => {
    expect(guestGiftQr({ gift: { ...gift, enabled: false } }, { inviteCode: "K7M4Q", side: "groom" })).toBe("");
  });
});

describe("withGuestGiftQrImage", () => {
  const url = "https://thiep.example.test/g/tok/gift-qr";
  const account = (side: string, accountNumber: string, fileId: string) => ({
    label: side,
    bankName: "Vietcombank",
    accountNumber,
    accountName: "TEN",
    side,
    qr: { fileId },
  });
  const content = { gift: { enabled: true, accounts: [account("groom", "0011001234567", "g"), account("bride", "0011007654321", "b")] } };
  type Shape = typeof content;

  it("points the image of the account the guest's QR pays to at the url; other accounts keep theirs", () => {
    const out = withGuestGiftQrImage(content, { inviteCode: "K7M4Q", side: "bride" }, url) as Shape;
    expect(out.gift.accounts[1]!.qr).toBe(url);
    expect(out.gift.accounts[0]!.qr).toEqual({ fileId: "g" });
  });

  it("leaves the stored content untouched", () => {
    withGuestGiftQrImage(content, { inviteCode: "K7M4Q", side: "groom" }, url);
    expect(content.gift.accounts[0]!.qr).toEqual({ fileId: "g" });
  });

  it("returns the content as is when the guest gets no gift QR", () => {
    expect(withGuestGiftQrImage(content, { inviteCode: null, side: "bride" }, url)).toBe(content);
  });
});

describe("withSharedGiftQrImages", () => {
  const ok = { bankName: "Vietcombank", accountNumber: "0011001234567" };
  const url = (i: number) => `https://x.test/i/s/gift-qr/${i}`;

  it("sets the generated image on each account that can pay and has no uploaded image", () => {
    const content = { gift: { enabled: true, accounts: [ok, { ...ok, qr: { fileId: "f" } }, { ...ok, bankName: "Nowhere" }, ok] } };
    const out = withSharedGiftQrImages(content, url) as typeof content;
    expect(out.gift.accounts.map((a) => (a as { qr?: unknown }).qr)).toEqual([url(0), { fileId: "f" }, undefined, url(3)]);
    expect(content.gift.accounts[0]).not.toHaveProperty("qr");
  });

  it("returns the same content when no account qualifies", () => {
    const content = { gift: { enabled: false, accounts: [ok] } };
    expect(withSharedGiftQrImages(content, url)).toBe(content);
    expect(withSharedGiftQrImages(null, url)).toBeNull();
  });
});
