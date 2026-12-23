import { describe, expect, it } from "vitest";
import { DEMO_GIFT_VARS, readDemoGiftAccount } from "./gift-env.js";

const full = {
  APP_DEMO_DEPLOYMENT: "1",
  DEMO_GIFT_BANK_NAME: "Vietcombank",
  DEMO_GIFT_BANK_BIN: "970436",
  DEMO_GIFT_ACCOUNT_NUMBER: "0000000000",
  DEMO_GIFT_ACCOUNT_NAME: "NGUYEN VAN A",
};

describe("readDemoGiftAccount on a demo deployment", () => {
  it("returns the account built from the four variables", () => {
    expect(readDemoGiftAccount(full)).toEqual({
      label: "Tài khoản demo",
      bankName: "Vietcombank",
      bankBin: "970436",
      accountNumber: "0000000000",
      accountName: "NGUYEN VAN A",
      side: "both",
    });
  });

  it("fails with every variable name when none is set", () => {
    const env = { APP_DEMO_DEPLOYMENT: "1" };
    expect(() => readDemoGiftAccount(env)).toThrow(DEMO_GIFT_VARS.join(", "));
  });

  it.each(DEMO_GIFT_VARS)("fails naming %s when only that one is missing", (name) => {
    const env: Record<string, string | undefined> = { ...full, [name]: "  " };
    expect(() => readDemoGiftAccount(env)).toThrow(name);
  });

  it.each([
    ["DEMO_GIFT_BANK_BIN", "97043"],
    ["DEMO_GIFT_BANK_BIN", "97043a"],
    ["DEMO_GIFT_ACCOUNT_NUMBER", "123"],
    ["DEMO_GIFT_ACCOUNT_NUMBER", "12345678901234567890"],
    ["DEMO_GIFT_ACCOUNT_NUMBER", "12 34 56"],
    ["DEMO_GIFT_ACCOUNT_NAME", "Nguyen Van A"],
    ["DEMO_GIFT_ACCOUNT_NAME", "NGUYỄN VĂN A"],
  ])("rejects a malformed %s without echoing the value", (name, value) => {
    const err = (() => {
      try {
        readDemoGiftAccount({ ...full, [name]: value });
      } catch (e) {
        return e as Error;
      }
      return null;
    })();
    expect(err).not.toBeNull();
    expect(err!.message).toContain(name);
    expect(err!.message).not.toContain(value);
  });
});

describe("readDemoGiftAccount elsewhere", () => {
  it("returns null without any variable, whatever the deployment flag", () => {
    expect(readDemoGiftAccount({})).toBeNull();
    expect(readDemoGiftAccount({ APP_DEMO_DEPLOYMENT: "0" })).toBeNull();
  });

  it("ignores a complete set when the deployment is not a demo", () => {
    const { APP_DEMO_DEPLOYMENT: _flag, ...rest } = full;
    expect(readDemoGiftAccount(rest)).toBeNull();
    expect(readDemoGiftAccount({ ...rest, APP_DEMO_DEPLOYMENT: "0" })).toBeNull();
  });

  it("fails on a partial set in either mode, naming the missing variables", () => {
    const partial = { DEMO_GIFT_BANK_NAME: "Vietcombank", DEMO_GIFT_BANK_BIN: "970436" };
    expect(() => readDemoGiftAccount(partial)).toThrow("DEMO_GIFT_ACCOUNT_NUMBER");
    expect(() => readDemoGiftAccount({ ...partial, APP_DEMO_DEPLOYMENT: "1" })).toThrow("DEMO_GIFT_ACCOUNT_NAME");
  });
});
