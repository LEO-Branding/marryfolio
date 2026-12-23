import { describe, expect, it } from "vitest";
import { coupleTransferNote, isSampleAssetPath, sharedGiftQrIndexes, sharedGiftQrPayload, vietqrPayload } from "./vietqr.js";

const couple = (groom: unknown, bride: unknown) => ({ couple: { groom: { name: groom }, bride: { name: bride } } });

describe("coupleTransferNote", () => {
  it("groom then bride, uppercase ASCII, words of one name joined", () => {
    expect(coupleTransferNote(couple("Kazuhiro", "Mỹ Duyên"))).toBe("MUNGCUOI KAZUHIRO MYDUYEN");
  });

  it("maps đ/Đ to D and strips diacritics and punctuation", () => {
    expect(coupleTransferNote(couple("Đạt", "Đỗ Thị-Hà."))).toBe("MUNGCUOI DAT DOTHIHA");
  });

  it("drops a name with nothing left after the ASCII filter, or both", () => {
    expect(coupleTransferNote(couple("健太", "Misaki"))).toBe("MUNGCUOI MISAKI");
    expect(coupleTransferNote(couple("健太", "美咲"))).toBe("MUNGCUOI");
  });

  it("is just the prefix for missing or malformed names", () => {
    expect(coupleTransferNote({})).toBe("MUNGCUOI");
    expect(coupleTransferNote(null)).toBe("MUNGCUOI");
    expect(coupleTransferNote(couple(42, undefined))).toBe("MUNGCUOI");
  });

  it("cuts at 25 characters and trims the end", () => {
    expect(coupleTransferNote(couple("Nguyen Hoang Minh Khoa", "Tran Thi Thu Ha"))).toBe("MUNGCUOI NGUYENHOANGMINHK");
    expect(coupleTransferNote(couple("Nguyen Hoang Minh Khoa", "Tran Thi Thu Ha"))).toHaveLength(25);
    expect(coupleTransferNote(couple("Abcdefghijklmno", "Q"))).toBe("MUNGCUOI ABCDEFGHIJKLMNO");
    expect(coupleTransferNote(couple("Abcdefghijklmnop", "Q"))).toBe("MUNGCUOI ABCDEFGHIJKLMNOP");
    expect(coupleTransferNote(couple("Abcdefghijklmnopq", "Q"))).toBe("MUNGCUOI ABCDEFGHIJKLMNOP");
  });
});

const content = (accounts: unknown[], extra: Record<string, unknown> = {}) => ({
  ...couple("Khoa", "Hà"),
  gift: { enabled: true, accounts, ...extra },
});
const good = { bankName: "Vietcombank", accountNumber: "0011001234567" };

describe("sharedGiftQrPayload / sharedGiftQrIndexes", () => {
  it("pays the account with the couple note", () => {
    const c = content([good]);
    expect(sharedGiftQrPayload(c, 0)).toBe(vietqrPayload({ bin: "970436", accountNumber: "0011001234567", note: "MUNGCUOI KHOA HA" }));
    expect(sharedGiftQrIndexes(c)).toEqual([0]);
  });

  it("an uploaded qr (object or url string) wins", () => {
    const c = content([{ ...good, qr: { fileId: "f" } }, { ...good, qr: "https://x.test/q.png" }, { ...good, qr: "" }, { ...good, qr: {} }]);
    expect(sharedGiftQrIndexes(c)).toEqual([2, 3]);
  });

  it("the template's sample placeholder path is not an upload; absolute urls and files still win", () => {
    const sample = (qr: string) => ({ ...good, qr });
    const c = content([
      sample("assets/sample/qr-mau.svg"),
      sample("  assets/sample/qr-mau.svg "),
      sample("assets/sample/../../evil.svg"),
      sample("assets/other/qr.svg"),
      sample("https://x.test/q.png"),
      { ...good, qr: { fileId: "f" } },
    ]);
    expect(sharedGiftQrIndexes(c)).toEqual([0, 1]);
    expect(isSampleAssetPath("assets/sample/a b.svg")).toBe(true);
    expect(isSampleAssetPath("assets\\sample\\x.svg")).toBe(false);
    expect(isSampleAssetPath(undefined)).toBe(false);
  });

  it("skips accounts without a resolvable BIN or a valid number, keeping positions", () => {
    const c = content([{ ...good, bankName: "Nowhere Bank" }, good, { ...good, accountNumber: "bad!" }, { ...good, accountNumber: 5 }, null, { ...good, bankBin: "970422" }]);
    expect(sharedGiftQrIndexes(c)).toEqual([1, 5]);
    expect(sharedGiftQrPayload(c, 5)).toContain("970422");
  });

  it("null when the gift section is off, declined, malformed or the index is out of range", () => {
    expect(sharedGiftQrPayload(content([good], { enabled: false }), 0)).toBeNull();
    expect(sharedGiftQrPayload(content([good], { declined: true }), 0)).toBeNull();
    expect(sharedGiftQrPayload({ gift: { enabled: true, accounts: "x" } }, 0)).toBeNull();
    expect(sharedGiftQrPayload(content([good]), 1)).toBeNull();
    expect(sharedGiftQrPayload(content([good]), -1)).toBeNull();
    expect(sharedGiftQrPayload(undefined, 0)).toBeNull();
    expect(sharedGiftQrIndexes(undefined)).toEqual([]);
  });
});
