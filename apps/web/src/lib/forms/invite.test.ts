import { describe, expect, it } from "vitest";
import { inviteSchema } from "./invite";

const base = { token: "tok", name: " An ", password: "0123456789" };

describe("inviteSchema", () => {
  it("trims the name", () => {
    expect(inviteSchema.parse(base)).toEqual({ ...base, name: "An" });
  });
  it("ignores a submitted email: the invite decides it", () => {
    expect(inviteSchema.parse({ ...base, email: "x@y.test" })).not.toHaveProperty("email");
  });
  it("rejects blank name, short password, missing token", () => {
    expect(inviteSchema.safeParse({ ...base, name: "   " }).success).toBe(false);
    expect(inviteSchema.safeParse({ ...base, password: "123456789" }).success).toBe(false);
    expect(inviteSchema.safeParse({ ...base, token: "" }).success).toBe(false);
  });
  it("rejects over-long password", () => {
    expect(inviteSchema.safeParse({ ...base, password: "x".repeat(129) }).success).toBe(false);
  });
});
