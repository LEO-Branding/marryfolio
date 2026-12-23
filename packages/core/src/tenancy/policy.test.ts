import { describe, expect, it } from "vitest";
import { ForbiddenError } from "../errors.js";
import { createPolicy } from "./policy.js";

const policy = createPolicy({
  roles: ["admin", "member"],
  matrix: {
    admin: { "notes.read": true, "notes.write": true },
    member: { "notes.read": true, "notes.write": "own" },
  },
});

describe("createPolicy", () => {
  it("applies true/false cells", () => {
    expect(policy.can("admin", "notes.write")).toBe(true);
    expect(policy.can("member", "notes.read")).toBe(true);
  });
  it("treats an own cell as allowed only for an owned record", () => {
    expect(policy.can("member", "notes.write")).toBe(false);
    expect(policy.can("member", "notes.write", { ownsRecord: false })).toBe(false);
    expect(policy.can("member", "notes.write", { ownsRecord: true })).toBe(true);
  });
  it("can throws ForbiddenError(unknown_role) for a role not in ROLES", () => {
    expect(() => policy.can("ghost", "notes.write")).toThrow(ForbiddenError);
    expect(() => policy.can("ghost", "notes.write")).toThrow(
      expect.objectContaining({ code: "unknown_role" }),
    );
  });
  it("isRole narrows to configured roles", () => {
    expect(policy.isRole("admin")).toBe(true);
    expect(policy.isRole("ghost")).toBe(false);
    expect(policy.roles).toEqual(["admin", "member"]);
  });
  it("assertCan throws ForbiddenError(forbidden) when denied", () => {
    expect(() => policy.assertCan("member", "notes.write")).toThrow(
      expect.objectContaining({ code: "forbidden" }),
    );
    expect(() => policy.assertCan("member", "notes.write", { ownsRecord: true })).not.toThrow();
  });
  it("an action missing from a role's row is denied", () => {
    const p = createPolicy({
      roles: ["a"],
      matrix: { a: {} as Record<"x", boolean> },
    });
    expect(p.can("a", "x")).toBe(false);
  });
});
