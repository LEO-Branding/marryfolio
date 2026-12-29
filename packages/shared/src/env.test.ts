import { describe, expect, it } from "vitest";
import { loadEnv } from "./env.js";

const valid = {
  DATABASE_URL: "postgresql://app:pw@localhost:5432/saas_local",
  BETTER_AUTH_SECRET: "x".repeat(32),
  BETTER_AUTH_URL: "http://localhost:3000",
};

describe("loadEnv", () => {
  it("parses a valid environment with defaults", () => {
    const env = loadEnv(valid);
    expect(env.NODE_ENV).toBe("development");
    expect(env.DATA_DIR).toBe("./data");
  });

  it("throws with a readable message when DATABASE_URL missing", () => {
    const { DATABASE_URL: _drop, ...rest } = valid;
    expect(() => loadEnv(rest)).toThrowError(/DATABASE_URL/);
  });

  it("aggregates multiple invalid vars into a single error", () => {
    const { DATABASE_URL: _drop, ...rest } = valid;
    const attempt = () => loadEnv({ ...rest, LOG_LEVEL: "loud" });
    expect(attempt).toThrowError(/DATABASE_URL/);
    expect(attempt).toThrowError(/LOG_LEVEL/);
  });

  it("needs a demo password of 8 characters on a demo deployment only, and never prints it", () => {
    const short = "s3cret" + "x";
    for (const APP_DEMO_PASSWORD of [undefined, "", short]) {
      const attempt = () => loadEnv({ ...valid, APP_DEMO_DEPLOYMENT: "1", APP_DEMO_PASSWORD });
      expect(attempt).toThrowError(/APP_DEMO_PASSWORD/);
      expect(attempt).not.toThrowError(new RegExp(short));
      expect(() => loadEnv({ ...valid, APP_DEMO_DEPLOYMENT: "0", APP_DEMO_PASSWORD })).not.toThrow();
    }
    expect(loadEnv({ ...valid, APP_DEMO_DEPLOYMENT: "1", APP_DEMO_PASSWORD: "x".repeat(8) }).APP_DEMO_DEPLOYMENT).toBe("1");
  });

  const signup = {
    ...valid,
    APP_PUBLIC_SIGNUP: "1",
    LEGAL_SELLER_NAME: "Example Operator",
    LEGAL_SELLER_ADDRESS: "1 Example Street",
    LEGAL_SELLER_EMAIL: "contact@example.test",
    LEGAL_EFFECTIVE_DATE: "2026-01-31",
    APP_MAIL_DOMAIN: "mail.example.test",
    APP_MAIL_DRY_RUN: "1",
  };

  it("lists every variable public sign-up is missing", () => {
    const attempt = () => loadEnv({ ...valid, APP_PUBLIC_SIGNUP: "1" });
    for (const name of [
      "LEGAL_SELLER_NAME",
      "LEGAL_SELLER_ADDRESS",
      "LEGAL_SELLER_EMAIL",
      "LEGAL_EFFECTIVE_DATE",
      "APP_MAIL_DOMAIN",
      "RESEND_API_KEY",
    ]) {
      expect(attempt, name).toThrowError(new RegExp(name));
    }
    expect(attempt).not.toThrowError(/LEGAL_SELLER_PHONE/);
  });

  it("refuses a sender domain that is not a lowercase hostname", () => {
    for (const domain of ["Example.com", "https://example.com", "mail@example.com", "localhost"]) {
      expect(() => loadEnv({ ...signup, APP_MAIL_DOMAIN: domain }), domain).toThrowError(/APP_MAIL_DOMAIN/);
    }
    expect(() => loadEnv({ ...valid, APP_MAIL_DOMAIN: "Example.com" })).not.toThrow();
  });

  it("treats a blank value as missing", () => {
    expect(() => loadEnv({ ...signup, LEGAL_SELLER_NAME: "  " })).toThrowError(/LEGAL_SELLER_NAME/);
  });

  it("accepts public sign-up with a mail key or dry run, with or without a phone", () => {
    expect(loadEnv(signup).LEGAL_SELLER_NAME).toBe("Example Operator");
    const { APP_MAIL_DRY_RUN: _drop, ...rest } = signup;
    expect(() => loadEnv({ ...rest, RESEND_API_KEY: "example-key", LEGAL_SELLER_PHONE: "000" })).not.toThrow();
    expect(() => loadEnv({ ...rest, APP_MAIL_DRY_RUN: "0" })).toThrowError(/RESEND_API_KEY/);
  });

  it("refuses a contact address that is not an email address", () => {
    for (const LEGAL_SELLER_EMAIL of ["contact", "contact@", "a b@example.test"]) {
      expect(() => loadEnv({ ...signup, LEGAL_SELLER_EMAIL }), LEGAL_SELLER_EMAIL).toThrowError(/LEGAL_SELLER_EMAIL/);
    }
    expect(() => loadEnv({ ...valid, LEGAL_SELLER_EMAIL: "contact" })).not.toThrow();
  });

  it("refuses public sign-up on a demo deployment", () => {
    const demo = { ...signup, APP_DEMO_DEPLOYMENT: "1", APP_DEMO_PASSWORD: "x".repeat(8) };
    expect(() => loadEnv(demo)).toThrowError(/APP_PUBLIC_SIGNUP/);
  });

  it("refuses an effective date that is not a real YYYY-MM-DD day", () => {
    for (const LEGAL_EFFECTIVE_DATE of ["2026-13-01", "2026-02-30", "31/01/2026"]) {
      expect(() => loadEnv({ ...signup, LEGAL_EFFECTIVE_DATE }), LEGAL_EFFECTIVE_DATE).toThrowError(
        /LEGAL_EFFECTIVE_DATE/,
      );
    }
  });

  it("needs none of them while public sign-up is off", () => {
    for (const APP_PUBLIC_SIGNUP of [undefined, "", "0", "true"]) {
      expect(() => loadEnv({ ...valid, APP_PUBLIC_SIGNUP })).not.toThrow();
    }
  });

  it("validates LOG_LEVEL and defaults to info", () => {
    expect(loadEnv(valid).LOG_LEVEL).toBe("info");
    expect(() => loadEnv({ ...valid, LOG_LEVEL: "loud" })).toThrowError(/LOG_LEVEL/);
  });
});
