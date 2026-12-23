import { describe, expect, it } from "vitest";
import { parseMoneyInput } from "./money";

describe("parseMoneyInput", () => {
  it("accepts grouped digits", () => {
    expect(parseMoneyInput("500.000")).toBe(500000);
    expect(parseMoneyInput("1,500,000 đ")).toBe(1500000);
  });

  it("rejects any fraction, since VND and JPY have no minor unit", () => {
    for (const raw of ["500.00", "500,00", "1.5", "1,500,000.00", "10.5.0", "1.0.0.0", "1.000.00"]) {
      expect(parseMoneyInput(raw), raw).toBeNull();
    }
    expect(parseMoneyInput("500,000")).toBe(500000);
  });

  it("rejects zero, negatives and text", () => {
    expect(parseMoneyInput("0")).toBeNull();
    expect(parseMoneyInput("-5000")).toBeNull();
    expect(parseMoneyInput("abc")).toBeNull();
    expect(parseMoneyInput("")).toBeNull();
  });
});
