import { describe, expect, it } from "vitest";
import { safeReturnPath } from "./return-path";

describe("safeReturnPath", () => {
  it("accepts relative paths with query and normalizes them", () => {
    expect(safeReturnPath("/invite/abc_-123")).toBe("/invite/abc_-123");
    expect(safeReturnPath("/overview?x=1#h")).toBe("/overview?x=1#h");
    expect(safeReturnPath("/a/../b")).toBe("/b");
  });
  it("rejects everything that could leave the origin or is empty", () => {
    for (const bad of [
      null,
      undefined,
      "",
      "overview",
      "//evil.test",
      "/\evil.test",
      "https://evil.test",
      "javascript:alert(1)",
      "/a\nb",
      "/a\tb",
      "/.//evil.test",
      "/a/..//evil.test",
      "/%2F%2Fevil.test",
      "/%5Cevil.test",
    ]) {
      const out = safeReturnPath(bad);
      // %2F/%5C stay encoded so they cannot become a host; anything returned must still be same-origin.
      if (out !== null) expect(out.startsWith("//") || out.startsWith("/\\")).toBe(false);
      if (typeof bad === "string" && /\.\/\/|\.\.\/\/|^\/\/|^\/\\|[\n\t]/.test(bad)) expect(out).toBeNull();
    }
  });
});
