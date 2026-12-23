import { describe, expect, it } from "vitest";
import { guestFormFields } from "./guest-form-fields";

describe("guestFormFields", () => {
  it("jp shows furigana and only the Japanese honorifics with their own hint", () => {
    expect(guestFormFields("jp")).toEqual({ furigana: "input", honorificSets: ["jp"], hintKey: "honorificHintJp" });
  });

  it("vn posts furigana as a hidden field and offers only the Vietnamese honorifics", () => {
    expect(guestFormFields("vn")).toEqual({ furigana: "hidden", honorificSets: ["vn"], hintKey: "honorificHint" });
  });

  it("an unknown market shows everything as before", () => {
    expect(guestFormFields(null)).toEqual({ furigana: "input", honorificSets: ["vn", "jp"], hintKey: "honorificHint" });
  });

  it("furigana is always posted, so an update never wipes a stored reading", () => {
    for (const market of ["vn", "jp", null, "other"]) {
      expect(["input", "hidden"], String(market)).toContain(guestFormFields(market).furigana);
    }
  });
});
