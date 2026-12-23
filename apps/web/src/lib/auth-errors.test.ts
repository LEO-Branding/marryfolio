import { describe, expect, it } from "vitest";
import { messagesFor } from "./i18n";
import { loginErrorKey } from "./auth-errors";

describe("loginErrorKey", () => {
  it("invalid credentials", () => {
    expect(loginErrorKey({ status: 401, code: "INVALID_EMAIL_OR_PASSWORD" })).toBe("invalid");
    expect(loginErrorKey({ status: 401 })).toBe("invalid");
  });
  it("banned user sees the locked-account message, not a retry prompt", () => {
    expect(loginErrorKey({ status: 403, code: "BANNED_USER" })).toBe("locked");
  });
  it("rate limited", () => {
    expect(loginErrorKey({ status: 429 })).toBe("rateLimited");
  });
  it("anything else is the generic failure, never the raw text", () => {
    expect(loginErrorKey({ status: 500 })).toBe("failed");
    expect(loginErrorKey(undefined)).toBe("failed");
  });
  it("every key reads in both locales", () => {
    expect(messagesFor("vi").errors.login.locked).toBe("Tài khoản đã bị khoá. Vui lòng liên hệ quản trị.");
    for (const key of ["invalid", "locked", "rateLimited", "failed"] as const) {
      expect(messagesFor("ja").errors.login[key]).not.toBe(messagesFor("vi").errors.login[key]);
    }
  });
});
