import { describe, expect, it } from "vitest";
import { parseMoneyInput } from "./money-input";

describe("parseMoneyInput", () => {
  it.each([
    ["1.500.000", 1500000],
    ["1,500,000", 1500000],
    ["1 500 000 ₫", 1500000],
    ["1500000đ", 1500000],
    ["¥300,000", 300000],
    ["300,000円", 300000],
    ["1500 VND", 1500],
    ["1.500.000 VNĐ", 1500000],
    ["1.500.000 vnđ", 1500000],
    ["1.500.000 đồng", 1500000],
    ["0", 0],
  ])("%s -> %i", (raw, want) => expect(parseMoneyInput(raw)).toBe(want));

  it("blank is null so the caller decides if it is required", () => {
    expect(parseMoneyInput("")).toBeNull();
    expect(parseMoneyInput("   ")).toBeNull();
  });

  it.each(["1.5", "12,50", "1.50", "1,5000", ".500", "1.500.00", "-5", "150万", "abc", "1e6", "1000000000001", "₫"])(
    "%s is rejected",
    (raw) => expect(parseMoneyInput(raw)).toBeNull(),
  );
});
