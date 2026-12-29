import { describe, expect, it } from "vitest";
import { workspaceSlug } from "./slug.js";

describe("workspaceSlug", () => {
  it("strips Vietnamese diacritics, including đ", () => {
    expect(workspaceSlug("Đám cưới Khoa & Hà")).toMatch(/^dam-cuoi-khoa-ha-[a-z0-9]{6}$/);
  });
  it("falls back to wedding when no Latin letter or digit is left", () => {
    expect(workspaceSlug("健太と美咲")).toMatch(/^wedding-[a-z0-9]{6}$/);
  });
  it("stays within 63 characters and never doubles the separator", () => {
    for (const name of ["a".repeat(80), "ab ".repeat(27)]) {
      const slug = workspaceSlug(name);
      expect(slug.length).toBeLessThanOrEqual(63);
      expect(slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    }
  });
  it("differs between two calls for one name", () => {
    expect(workspaceSlug("Khoa")).not.toBe(workspaceSlug("Khoa"));
  });
});
