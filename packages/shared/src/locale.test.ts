import { describe, expect, it } from "vitest";
import { isLocale, LOCALES, pickLocale } from "./locale.js";

describe("locale", () => {
  it("supports exactly vi and ja", () => {
    expect([...LOCALES]).toEqual(["vi", "ja"]);
  });

  it("pickLocale takes the first supported candidate", () => {
    expect(pickLocale(["xx", null, "ja"], "vi")).toBe("ja");
  });

  it("pickLocale falls back when nothing matches", () => {
    expect(pickLocale([], "vi")).toBe("vi");
    expect(pickLocale([undefined, "en"], "ja")).toBe("ja");
  });

  it("isLocale rejects unsupported values", () => {
    expect(isLocale("en")).toBe(false);
    expect(isLocale(undefined)).toBe(false);
    expect(isLocale("ja")).toBe(true);
  });
});
