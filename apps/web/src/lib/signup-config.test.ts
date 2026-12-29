import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { legalDetails, publicSignup } from "./signup-config";

const env = {
  DATABASE_URL: "postgresql://app:pw@localhost:5432/example",
  BETTER_AUTH_SECRET: "x".repeat(32),
  BETTER_AUTH_URL: "http://localhost:3000",
  APP_DEMO_DEPLOYMENT: "",
  APP_PUBLIC_SIGNUP: "1",
  LEGAL_SELLER_NAME: "Example Operator",
  LEGAL_SELLER_ADDRESS: "1 Example Street",
  LEGAL_SELLER_EMAIL: "contact@example.test",
  LEGAL_SELLER_PHONE: "",
  LEGAL_EFFECTIVE_DATE: "2026-01-31",
  APP_MAIL_DOMAIN: "mail.example.test",
  APP_MAIL_DRY_RUN: "1",
};

beforeEach(() => {
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
});
afterEach(() => vi.unstubAllEnvs());

describe("publicSignup", () => {
  it("is on only for 1", () => {
    expect(publicSignup()).toBe(true);
    for (const value of ["", "0", "true"]) {
      vi.stubEnv("APP_PUBLIC_SIGNUP", value);
      expect(publicSignup(), value).toBe(false);
    }
  });
});

describe("legalDetails", () => {
  it("returns the operator details, with no phone as null", () => {
    expect(legalDetails()).toEqual({
      name: "Example Operator",
      address: "1 Example Street",
      email: "contact@example.test",
      phone: null,
      effectiveDate: "2026-01-31",
    });
    vi.stubEnv("LEGAL_SELLER_PHONE", "+00 000 000");
    expect(legalDetails().phone).toBe("+00 000 000");
  });

  it("throws while public sign-up is off", () => {
    vi.stubEnv("APP_PUBLIC_SIGNUP", "");
    expect(() => legalDetails()).toThrowError(/APP_PUBLIC_SIGNUP/);
  });

  it("throws instead of rendering a page with a missing detail", () => {
    vi.stubEnv("LEGAL_SELLER_ADDRESS", "");
    expect(() => legalDetails()).toThrowError(/LEGAL_SELLER_ADDRESS/);
  });
});
