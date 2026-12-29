import { describe, expect, it } from "vitest";
import {
  AMBIGUOUS_BANK_KEYS,
  crc16Ccitt,
  giftQrAccountIndex,
  giftQrPayload,
  giftQrPayloadWithoutCode,
  pickGiftAccount,
  resolveBankBin,
  tlv,
  transferNote,
  vietqrPayload,
  type GiftAccount,
} from "./vietqr.js";

// Independent reader so the payload is checked against the EMVCo layout, not against the implementation.
function readTlv(s: string): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  let i = 0;
  while (i < s.length) {
    const id = s.slice(i, i + 2);
    const len = Number(s.slice(i + 2, i + 4));
    out.push([id, s.slice(i + 4, i + 4 + len)]);
    i += 4 + len;
  }
  return out;
}

const len2 = (s: string) => String(s.length).padStart(2, "0");

describe("crc16Ccitt / tlv", () => {
  it("matches the standard CRC-16/CCITT-FALSE check value", () => {
    expect(crc16Ccitt("123456789")).toBe("29B1");
  });

  it("tlv encodes id, 2-digit length and value", () => {
    expect(tlv("01", "11")).toBe("010211");
  });

  it("tlv throws when the value does not fit a 2-digit length", () => {
    expect(() => tlv("62", "x".repeat(100))).toThrow();
  });
});

describe("vietqrPayload", () => {
  const input = { bin: "970436", accountNumber: "0011001234567", note: "MUNGCUOI K7M2Q" };

  it("builds the NAPAS static payload with the CRC last", () => {
    const p = vietqrPayload(input);
    expect(p.startsWith("000201010211")).toBe(true);

    const bank = "0006970436" + "0113" + "0011001234567";
    const t38 = "0010A000000727" + "01" + len2(bank) + bank + "0208QRIBFTTA";
    expect(p).toContain("38" + len2(t38) + t38);
    expect(p).toContain("5303704" + "5802VN" + "62" + len2("0814MUNGCUOI K7M2Q") + "0814MUNGCUOI K7M2Q" + "6304");

    const body = p.slice(0, -4);
    expect(body.endsWith("6304")).toBe(true);
    expect(p.slice(-4)).toBe(crc16Ccitt(body));
  });

  it("parses back to the expected fields in order", () => {
    const fields = readTlv(vietqrPayload(input));
    expect(fields.map(([id]) => id)).toEqual(["00", "01", "38", "53", "58", "62", "63"]);
    const get = (id: string) => fields.find(([k]) => k === id)![1];
    expect(get("01")).toBe("11");
    expect(get("53")).toBe("704");
    expect(get("58")).toBe("VN");
    expect(readTlv(get("62"))).toEqual([["08", "MUNGCUOI K7M2Q"]]);
    const t38 = readTlv(get("38"));
    expect(t38.map(([id]) => id)).toEqual(["00", "01", "02"]);
    expect(t38[0]![1]).toBe("A000000727");
    expect(t38[2]![1]).toBe("QRIBFTTA");
    expect(readTlv(t38[1]![1])).toEqual([
      ["00", "970436"],
      ["01", "0011001234567"],
    ]);
  });

  it("keeps the payload without an amount byte-identical", () => {
    expect(vietqrPayload(input)).toBe(
      "00020101021138570010A00000072701270006970436011300110012345670208QRIBFTTA53037045802VN62180814MUNGCUOI K7M2Q6304FDAC",
    );
  });

  it("carries an amount as a dynamic QR with tag 54 right after the currency", () => {
    const p = vietqrPayload({ ...input, amount: 490000 });
    expect(p.startsWith("000201010212")).toBe(true);
    expect(p).toContain("53037045406490000");
    expect(readTlv(p).map(([id]) => id)).toEqual(["00", "01", "38", "53", "54", "58", "62", "63"]);
    expect(p.slice(-4)).toBe(crc16Ccitt(p.slice(0, -4)));
    expect(vietqrPayload({ ...input, amount: 9_999_999_999_999 })).toContain("54139999999999999");
  });

  it("rejects an amount that is not a positive integer of at most 13 digits", () => {
    for (const amount of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 10_000_000_000_000]) {
      expect(() => vietqrPayload({ ...input, amount }), String(amount)).toThrow("amount");
    }
  });

  it("strips spaces and dashes from the account number", () => {
    expect(vietqrPayload({ ...input, accountNumber: "0011 0012-34567" })).toBe(vietqrPayload(input));
  });

  it("rejects bad accounts and bins", () => {
    expect(() => vietqrPayload({ ...input, accountNumber: "0011.0012" })).toThrow();
    expect(() => vietqrPayload({ ...input, accountNumber: "0011ä" })).toThrow();
    expect(() => vietqrPayload({ ...input, accountNumber: "1".repeat(20) })).toThrow();
    expect(() => vietqrPayload({ ...input, accountNumber: " - " })).toThrow();
    expect(() => vietqrPayload({ ...input, accountNumber: "" })).toThrow();
    expect(() => vietqrPayload({ ...input, bin: "97043" })).toThrow();
    expect(() => vietqrPayload({ ...input, bin: "97043A" })).toThrow();
  });

  it("rejects a note that is empty, non-ASCII or too long", () => {
    expect(() => vietqrPayload({ ...input, note: "" })).toThrow();
    expect(() => vietqrPayload({ ...input, note: "Mừng cưới" })).toThrow();
    expect(() => vietqrPayload({ ...input, note: "x".repeat(26) })).toThrow();
  });
});

describe("resolveBankBin", () => {
  it("an explicit bankBin wins", () => {
    expect(resolveBankBin({ bankBin: "970436", bankName: "Techcombank" })).toBe("970436");
  });

  it("matches Vietcombank by name, code and long form", () => {
    expect(resolveBankBin({ bankName: "Vietcombank" })).toBe("970436");
    expect(resolveBankBin({ bankName: "VCB" })).toBe("970436");
    expect(resolveBankBin({ bankName: "ngân hàng vietcombank" })).toBe("970436");
  });

  it("matches Techcombank", () => {
    expect(resolveBankBin({ bankName: "Techcombank" })).toBe("970407");
  });

  it("returns null for unknown, foreign or partial names", () => {
    expect(resolveBankBin({ bankName: "三菱UFJ銀行" })).toBeNull();
    expect(resolveBankBin({ bankName: "Bank" })).toBeNull();
    expect(resolveBankBin({ bankName: "Vietco" })).toBeNull();
    expect(resolveBankBin({})).toBeNull();
  });

  it("keeps the common positive cases resolving after ambiguity filtering", () => {
    expect(resolveBankBin({ bankName: "Vietcombank" })).toBe("970436");
    expect(resolveBankBin({ bankName: "VCB" })).toBe("970436");
    expect(resolveBankBin({ bankName: "ngân hàng vietcombank" })).toBe("970436");
    expect(resolveBankBin({ bankName: "Techcombank" })).toBe("970407");
  });

  it("never resolves a name that two different banks share", () => {
    // SaigonBank (SGICB, 970400) and "TMCP Sài Gòn" (SCB, 970429) both normalize to "saigon".
    expect(AMBIGUOUS_BANK_KEYS.has("saigon")).toBe(true);
    expect(resolveBankBin({ bankName: "Saigonbank" })).toBeNull();
    expect(AMBIGUOUS_BANK_KEYS.size).toBeGreaterThan(0);
    for (const key of AMBIGUOUS_BANK_KEYS) expect(resolveBankBin({ bankName: key })).toBeNull();
    // An explicit bankBin still disambiguates.
    expect(resolveBankBin({ bankBin: "970400", bankName: "Saigonbank" })).toBe("970400");
  });

  it("ignores a malformed bankBin and falls back to the name", () => {
    expect(resolveBankBin({ bankBin: "97043", bankName: "VCB" })).toBe("970436");
    expect(resolveBankBin({ bankBin: "97043" })).toBeNull();
  });
});

describe("pickGiftAccount", () => {
  const A: GiftAccount = { label: "A", bankName: "Vietcombank", accountNumber: "111", side: "bride" };
  const B: GiftAccount = { label: "B", bankName: "Techcombank", accountNumber: "222" };
  const C: GiftAccount = { label: "C", bankName: "Some Unknown Bank", accountNumber: "333", side: "groom" };
  const accounts = [A, B, C];

  it("prefers the guest's own side, then both/unset; accounts without a BIN are skipped", () => {
    expect(pickGiftAccount(accounts, "groom")).toEqual({ ...B, bin: "970407" });
    expect(pickGiftAccount(accounts, "bride")).toEqual({ ...A, bin: "970436" });
    expect(pickGiftAccount(accounts, "both")).toEqual({ ...B, bin: "970407" });
  });

  it("treats an explicit side of both as a fallback match", () => {
    const both: GiftAccount = { ...B, side: "both" };
    expect(pickGiftAccount([A, both], "groom")).toEqual({ ...both, bin: "970407" });
  });

  it("falls back to the first resolvable account of the other side", () => {
    expect(pickGiftAccount([C, A], "groom")).toEqual({ ...A, bin: "970436" });
  });

  it("skips an account whose number is invalid and uses the next valid one", () => {
    const bad: GiftAccount = { ...B, accountNumber: "12.34" };
    expect(pickGiftAccount([bad, A], "bride")).toEqual({ ...A, bin: "970436" });
    expect(pickGiftAccount([bad, { ...B, accountNumber: "0011 0012-34567" }], "groom")).toMatchObject({ bin: "970407" });
    expect(pickGiftAccount([bad], "groom")).toBeNull();
  });

  it("returns null when no account has a BIN", () => {
    expect(pickGiftAccount([C], "groom")).toBeNull();
    expect(pickGiftAccount([], "groom")).toBeNull();
  });
});

describe("transferNote", () => {
  it("is MUNGCUOI plus the code", () => {
    expect(transferNote("K7M2Q")).toBe("MUNGCUOI K7M2Q");
  });
});

describe("giftQrPayload", () => {
  const account = { label: "Chú rể", bankName: "Vietcombank", accountNumber: "0011001234567", accountName: "NGUYEN VAN A" };
  const content = { gift: { enabled: true, accounts: [account] } };
  const guest = { inviteCode: "K7M2Q", side: "groom" as const };

  it("builds the payload of the picked account with the code note", () => {
    expect(giftQrPayload({ content, guest })).toBe(
      vietqrPayload({ bin: "970436", accountNumber: "0011001234567", note: "MUNGCUOI K7M2Q" }),
    );
  });

  it("returns null when gifts are off, declined, codeless or unresolvable", () => {
    expect(giftQrPayload({ content: {}, guest })).toBeNull();
    expect(giftQrPayload({ content: { gift: { ...content.gift, enabled: false } }, guest })).toBeNull();
    expect(giftQrPayload({ content: { gift: { ...content.gift, declined: true } }, guest })).toBeNull();
    expect(giftQrPayload({ content, guest: { ...guest, inviteCode: null } })).toBeNull();
    expect(giftQrPayload({ content: { gift: { enabled: true, accounts: [{ ...account, bankName: "三菱UFJ銀行" }] } }, guest })).toBeNull();
  });

  it("never throws on malformed content", () => {
    expect(giftQrPayload({ content: { gift: { enabled: true, accounts: [{ ...account, accountNumber: "12.34" }] } }, guest })).toBeNull();
    expect(giftQrPayload({ content: null, guest })).toBeNull();
    expect(giftQrPayload({ content: "x", guest })).toBeNull();
    expect(giftQrPayload({ content: { gift: { enabled: true, accounts: "nope" } }, guest })).toBeNull();
    expect(giftQrPayload({ content: { gift: { enabled: true, accounts: [null, 5, { bankName: 7, accountNumber: 9 }] } }, guest })).toBeNull();
  });
});

describe("giftQrAccountIndex", () => {
  const vcb = (side?: string) => ({ bankName: "Vietcombank", accountNumber: "0011001234567", ...(side ? { side } : {}) });
  const guest = (side: "groom" | "bride" | "both", inviteCode: string | null = "K7M4Q") => ({ inviteCode, side });

  it("is the position in content.gift.accounts of the account the guest's QR pays to", () => {
    const content = { gift: { enabled: true, accounts: ["junk", vcb("groom"), vcb("bride")] } };
    expect(giftQrAccountIndex({ content, guest: guest("bride") })).toBe(2);
    expect(giftQrAccountIndex({ content, guest: guest("groom") })).toBe(1);
  });

  it("counts accounts that cannot take a QR, so the index still points into the stored array", () => {
    const content = { gift: { enabled: true, accounts: [{ bankName: "Ngân hàng Sen Việt", accountNumber: "1", side: "bride" }, vcb()] } };
    expect(giftQrAccountIndex({ content, guest: guest("bride") })).toBe(1);
  });

  it("is null whenever the guest gets no gift QR", () => {
    const accounts = [vcb("groom")];
    expect(giftQrAccountIndex({ content: { gift: { enabled: true, declined: true, accounts } }, guest: guest("groom") })).toBeNull();
    expect(giftQrAccountIndex({ content: { gift: { enabled: false, accounts } }, guest: guest("groom") })).toBeNull();
    expect(giftQrAccountIndex({ content: { gift: { enabled: true, accounts } }, guest: guest("groom", null) })).toBeNull();
    expect(giftQrAccountIndex({ content: null, guest: guest("groom") })).toBeNull();
  });
});

describe("giftQrPayloadWithoutCode", () => {
  const vcb = (accountNumber: string, side: string, over: object = {}) => ({ bankName: "Vietcombank", accountNumber, side, ...over });
  const content = {
    couple: { groom: { name: "Minh" }, bride: { name: "Hà" } },
    gift: { enabled: true, accounts: [vcb("111", "groom"), vcb("222", "bride", { qr: { fileId: "f" } })] },
  };
  const guest = { inviteCode: "K7M2Q", side: "bride" as const };

  it("pays the guest's picked account with the couple's note, even where that account has an uploaded image", () => {
    expect(giftQrPayloadWithoutCode({ content, guest })).toBe(
      vietqrPayload({ bin: "970436", accountNumber: "222", note: "MUNGCUOI MINH HA" }),
    );
  });

  it("is null when no account can pay, and never throws", () => {
    expect(giftQrPayloadWithoutCode({ content: { gift: { enabled: true, accounts: [{ bankName: "X", accountNumber: "1" }] } }, guest })).toBeNull();
    expect(giftQrPayloadWithoutCode({ content: { gift: { ...content.gift, declined: true } }, guest })).toBeNull();
    expect(giftQrPayloadWithoutCode({ content, guest: { ...guest, inviteCode: null } })).toBeNull();
    expect(giftQrPayloadWithoutCode({ content: null, guest })).toBeNull();
  });
});
