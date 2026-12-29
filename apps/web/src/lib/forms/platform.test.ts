import { describe, expect, it } from "vitest";
import { inviteLocaleForTimezone, tenantCreateSchema, tenantReinviteSchema, tenantSuspendSchema, userBanSchema } from "./platform";

describe("tenantReinviteSchema", () => {
  const tenantId = "0b6f1c1e-5a0e-4e0a-9d33-1c5f2f1b7a10";
  it("accepts vi and ja and rejects any other language", () => {
    expect(tenantReinviteSchema.safeParse({ tenantId, locale: "ja" }).success).toBe(true);
    expect(tenantReinviteSchema.safeParse({ tenantId, locale: "vi" }).success).toBe(true);
    expect(tenantReinviteSchema.safeParse({ tenantId, locale: "en" }).success).toBe(false);
    expect(tenantReinviteSchema.safeParse({ tenantId }).success).toBe(false);
  });
});

describe("inviteLocaleForTimezone", () => {
  it("Asia/Tokyo is ja, everything else vi", () => {
    expect(inviteLocaleForTimezone("Asia/Tokyo")).toBe("ja");
    expect(inviteLocaleForTimezone("Asia/Ho_Chi_Minh")).toBe("vi");
    expect(inviteLocaleForTimezone("UTC")).toBe("vi");
  });
});

describe("tenantCreateSchema", () => {
  const ok = { name: " Acme ", slug: "acme-1", timezone: "UTC", adminEmail: " a@b.test " };

  it("trims and accepts a valid input", () => {
    expect(tenantCreateSchema.parse(ok)).toEqual({
      name: "Acme",
      slug: "acme-1",
      timezone: "UTC",
      adminEmail: "a@b.test",
    });
  });

  it.each(["Acme", "a b", "-a", "a-", "a--b", "a_b", ""])("rejects slug %j", (slug) => {
    expect(tenantCreateSchema.safeParse({ ...ok, slug }).success).toBe(false);
  });

  it("rejects an unknown timezone and a bad email", () => {
    expect(tenantCreateSchema.safeParse({ ...ok, timezone: "Mars/Base" }).success).toBe(false);
    expect(tenantCreateSchema.safeParse({ ...ok, adminEmail: "nope" }).success).toBe(false);
  });
});

describe("userBanSchema", () => {
  it("requires a non-blank reason", () => {
    expect(userBanSchema.safeParse({ userId: "u", reason: "   " }).success).toBe(false);
    expect(userBanSchema.safeParse({ userId: "u", reason: "spam" }).success).toBe(true);
  });
});

describe("tenantSuspendSchema", () => {
  const tenantId = "0b6f1c1e-5a0e-4e0a-9d33-1c5f2f1b7a10";
  it("requires a workspace id and a reason of 1 to 500 characters", () => {
    expect(tenantSuspendSchema.safeParse({ tenantId, reason: "spam" }).success).toBe(true);
    expect(tenantSuspendSchema.safeParse({ tenantId, reason: "   " }).success).toBe(false);
    expect(tenantSuspendSchema.safeParse({ tenantId, reason: "x".repeat(501) }).success).toBe(false);
    expect(tenantSuspendSchema.safeParse({ tenantId: "nope", reason: "spam" }).success).toBe(false);
  });
});
