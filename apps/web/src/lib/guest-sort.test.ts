import { describe, expect, it } from "vitest";
import { sortGuests } from "./guest-sort";

const g = (displayName: string, furigana: string | null) => ({ displayName, furigana });

describe("sortGuests", () => {
  const guests = [g("小川", "おがわ"), g("山田", "やまだ"), g("木村", "きむら")];

  it("sorts a Japanese list by reading, not by code point", () => {
    expect(sortGuests(guests, "jp").map((x) => x.displayName)).toEqual(["小川", "木村", "山田"]);
  });

  it("falls back to the name when there is no reading, and keeps ties in the given order", () => {
    const list = [g("やまだ", null), g("あいだ", "あいだ"), g("B", "x"), g("A", "x")];
    expect(sortGuests(list, "jp").map((x) => x.displayName)).toEqual(["B", "A", "あいだ", "やまだ"]);
  });

  it("keeps the existing order for vn and for an unknown market, without mutating the input", () => {
    expect(sortGuests(guests, "vn")).toEqual(guests);
    expect(sortGuests(guests, null)).toEqual(guests);
    sortGuests(guests, "jp");
    expect(guests.map((x) => x.displayName)).toEqual(["小川", "山田", "木村"]);
  });
});
