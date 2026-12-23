import { describe, expect, it } from "vitest";
import { suggestGuestByPayer } from "./payer-match.js";

const guests = [
  { id: "hung", displayName: "Nguyễn Văn Hùng", furigana: null },
  { id: "lan", displayName: "Nguyễn Thị Lan", furigana: null },
  { id: "aya", displayName: "渡辺 彩", furigana: "わたなべ あや" },
];

describe("suggestGuestByPayer", () => {
  it("matches a Vietnamese name ignoring case and diacritics", () => {
    expect(suggestGuestByPayer("NGUYEN VAN HUNG", guests)).toBe("hung");
    expect(suggestGuestByPayer("nguyen thi lan", guests)).toBe("lan");
  });
  it("returns null when the payer is only a shared family name", () => {
    expect(suggestGuestByPayer("NGUYEN", guests)).toBeNull();
  });
  it("matches Japanese payers by furigana, half-width or katakana, and by family name", () => {
    expect(suggestGuestByPayer("ﾜﾀﾅﾍﾞ", guests)).toBe("aya");
    expect(suggestGuestByPayer("ワタナベ アヤ", guests)).toBe("aya");
  });
  it("returns null for a missing or empty payer", () => {
    expect(suggestGuestByPayer(null, guests)).toBeNull();
    expect(suggestGuestByPayer("  ", guests)).toBeNull();
  });
  it("returns null when several guests match", () => {
    const twins = [
      { id: "a", displayName: "Trần Văn Hải", furigana: null },
      { id: "b", displayName: "Trần Văn Hải", furigana: null },
    ];
    expect(suggestGuestByPayer("TRAN VAN HAI", twins)).toBeNull();
  });
});
