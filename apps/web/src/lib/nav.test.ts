import { describe, expect, it } from "vitest";
import { policy } from "@app/app-config";
import { navFor } from "./nav";

const hrefs = (role: string) => navFor({ role, policy }, "vi").map((i) => i.href);

describe("navFor", () => {
  it("member and viewer do not see the settings pages", () => {
    for (const role of ["member", "viewer"]) {
      const h = hrefs(role);
      expect(h).not.toContain("/settings/staff");
      expect(h).not.toContain("/settings");
      expect(h).not.toContain("/settings/audit");
    }
  });

  it("admin sees everything, ordered by `order`", () => {
    expect(hrefs("admin")).toEqual([
      "/wedding",
      "/guests",
      "/rsvp",
      "/schedule",
      "/budget",
      "/gifts",
      "/settings",
      "/settings/staff",
      "/settings/mail-templates",
      "/settings/audit",
    ]);
  });

  it("viewer sees the day schedule but not budget or gifts", () => {
    expect(hrefs("viewer")).toContain("/schedule");
    expect(hrefs("viewer")).not.toContain("/budget");
    expect(hrefs("viewer")).not.toContain("/gifts");
  });

  it("every role sees the wedding workspace and the guest list", () => {
    for (const role of ["admin", "member", "viewer"]) {
      expect(hrefs(role)).toContain("/wedding");
      expect(hrefs(role)).toContain("/guests");
    }
  });

  it("a role a vertical removed fails closed", () => {
    expect(() => navFor({ role: "ghost", policy }, "vi")).toThrow();
  });

  it("labels follow the locale", () => {
    const guests = (locale: "vi" | "ja") => navFor({ role: "admin", policy }, locale).find((i) => i.href === "/guests")!.label;
    expect(guests("vi")).toBe("Khách mời");
    expect(guests("ja")).toBe("ゲスト");
  });
});
