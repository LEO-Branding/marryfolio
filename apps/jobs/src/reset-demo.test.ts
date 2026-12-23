import { describe, expect, it } from "vitest";
import { assertDemoSlugs, DEMO_TENANTS } from "./reset-demo.js";

describe("DEMO_TENANTS", () => {
  it("is exactly the two demo tenants, JP on Tokyo time", () => {
    expect(DEMO_TENANTS).toEqual([
      { slug: "demo-vn", name: "Demo VN" },
      { slug: "demo-jp", name: "Demo JP", timezone: "Asia/Tokyo" },
    ]);
  });
});

describe("assertDemoSlugs", () => {
  it("accepts the demo list", () => {
    expect(() => assertDemoSlugs(DEMO_TENANTS)).not.toThrow();
  });
  it.each(["demo", "real-tenant", "Demo-VN", "demo-", "demo-vn; drop", "xdemo-vn", "demo-vn\n"])(
    "rejects %j",
    (slug) => {
      expect(() => assertDemoSlugs([{ slug, name: "x" }])).toThrow(/demo-/);
    },
  );
  it("rejects the whole list when one slug is bad", () => {
    expect(() =>
      assertDemoSlugs([
        { slug: "demo-vn", name: "a" },
        { slug: "real-tenant", name: "b" },
      ]),
    ).toThrow(/real-tenant/);
  });
});
