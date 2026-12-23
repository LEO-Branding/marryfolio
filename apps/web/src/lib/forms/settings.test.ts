import { describe, expect, it } from "vitest";
import {
  generalSchema,
  inviteCreateSchema,
  roleChangeSchema,
} from "./settings";

describe("roleChangeSchema", () => {
  it("accepts a configured role and rejects anything else", () => {
    expect(roleChangeSchema.safeParse({ membershipId: "m1", role: "member" }).success).toBe(true);
    expect(roleChangeSchema.safeParse({ membershipId: "m1", role: "owner" }).success).toBe(false);
    expect(roleChangeSchema.safeParse({ membershipId: "", role: "admin" }).success).toBe(false);
  });
});

describe("inviteCreateSchema", () => {
  it("trims the email and checks the role", () => {
    expect(inviteCreateSchema.parse({ email: " a@b.test ", role: "admin" })).toEqual({
      email: "a@b.test",
      role: "admin",
    });
    expect(inviteCreateSchema.safeParse({ email: "not-an-email", role: "admin" }).success).toBe(false);
    expect(inviteCreateSchema.safeParse({ email: "a@b.test", role: "root" }).success).toBe(false);
    expect(inviteCreateSchema.safeParse({ role: "admin" }).success).toBe(false);
  });
});

describe("generalSchema", () => {
  it("needs a name and a real timezone", () => {
    expect(generalSchema.safeParse({ name: " Acme ", timezone: "Asia/Ho_Chi_Minh" }).data).toEqual({
      name: "Acme",
      timezone: "Asia/Ho_Chi_Minh",
    });
    expect(generalSchema.safeParse({ name: "  ", timezone: "UTC" }).success).toBe(false);
    expect(generalSchema.safeParse({ name: "Acme", timezone: "Mars/Base" }).success).toBe(false);
  });
});
