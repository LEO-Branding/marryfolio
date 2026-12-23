import { describe, expect, it } from "vitest";
import { guestLink } from "./guest-link";

describe("guestLink", () => {
  it("joins base and token under /g/", () => {
    expect(guestLink("https://app.example.com", "abc")).toBe("https://app.example.com/g/abc");
  });

  it("handles one or several trailing slashes on the base", () => {
    expect(guestLink("https://app.example.com/", "abc")).toBe("https://app.example.com/g/abc");
    expect(guestLink("https://app.example.com///", "abc")).toBe("https://app.example.com/g/abc");
  });

  it("keeps a base path", () => {
    expect(guestLink("http://localhost:3000/base/", "t")).toBe("http://localhost:3000/base/g/t");
  });
});
