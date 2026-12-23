import { describe, expect, it } from "vitest";
import { defaultInviteRole } from "./invite-role";

const r = (...values: string[]) => values.map((value) => ({ value }));

describe("defaultInviteRole", () => {
  it("skips admin, whatever its position", () => {
    expect(defaultInviteRole(r("admin", "member"))).toBe("member");
    expect(defaultInviteRole(r("member", "staff", "admin"))).toBe("member");
  });
  it("falls back to admin only when it is the sole role", () => {
    expect(defaultInviteRole(r("admin"))).toBe("admin");
    expect(defaultInviteRole([])).toBeUndefined();
  });
});
