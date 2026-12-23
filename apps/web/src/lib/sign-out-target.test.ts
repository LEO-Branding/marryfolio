import { describe, expect, it } from "vitest";
import { signOutTarget } from "./return-path";

describe("signOutTarget", () => {
  it("keeps a same-origin path and falls back to /login otherwise", () => {
    expect(signOutTarget("/invite/abc")).toBe("/invite/abc");
    expect(signOutTarget(undefined)).toBe("/login");
    expect(signOutTarget("https://evil.test")).toBe("/login");
    expect(signOutTarget("//evil.test")).toBe("/login");
  });
});
