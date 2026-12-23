import { describe, expect, it } from "vitest";
import { inviteSignOutTarget, inviteViewState } from "./invite-view";
import { translatorFor } from "./i18n";

describe("inviteViewState", () => {
  it("matches the signed-in email case-insensitively", () => {
    expect(inviteViewState("Ann@Example.com", "ann@example.com")).toBe("match");
  });
  it("reports a different signed-in account", () => {
    expect(inviteViewState("other@example.com", "ann@example.com")).toBe("wrongAccount");
  });
  it("shows the create-account form with no session", () => {
    expect(inviteViewState(null, "ann@example.com")).toBe("anonymous");
  });
});

describe("inviteSignOutTarget", () => {
  it("returns to the invite, not to the login form", () => {
    expect(inviteSignOutTarget("abc_-123")).toBe("/invite/abc_-123");
  });
  it("encodes a token so it cannot escape the path", () => {
    const target = inviteSignOutTarget("a/../..//evil.test");
    expect(target.startsWith("/invite/")).toBe(true);
    expect(target.slice("/invite/".length)).not.toContain("/");
  });
});

describe("auth.invite.wrongAccount", () => {
  for (const locale of ["vi", "ja"] as const) {
    it(`names the signed-in and the invited email in ${locale}`, () => {
      const t = translatorFor(locale, "auth");
      const out = t.rich("invite.wrongAccount", {
        email: "invited@example.com",
        current: "current@example.com",
        b: (chunks) => `[${chunks}]`,
      });
      const text = String(out);
      expect(text).toContain("[current@example.com]");
      expect(text).toContain("[invited@example.com]");
    });
  }
});
