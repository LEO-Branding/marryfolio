import { describe, expect, it } from "vitest";
import { composeGreeting } from "./greeting.js";

describe("composeGreeting", () => {
  it("vi: honorific then name", () => {
    expect(composeGreeting("vi", "anh", "Minh", null)).toBe("Trân trọng kính mời anh Minh");
  });

  it("vi: gia_dinh invites the whole family", () => {
    expect(composeGreeting("vi", "gia_dinh", "chú Ba", null)).toBe("Trân trọng kính mời chú Ba và gia đình");
  });

  it("ja: name with 様", () => {
    expect(composeGreeting("ja", "sama", "山田太郎", null)).toBe("山田太郎 様");
  });

  it("ja: gokazoku adds ご家族様", () => {
    expect(composeGreeting("ja", "gokazoku", "山田太郎", null)).toBe("山田太郎 様 ご家族様");
  });

  it("a non-empty override wins; a blank one does not", () => {
    expect(composeGreeting("vi", "anh", "Minh", "Thân mời Minh")).toBe("Thân mời Minh");
    expect(composeGreeting("ja", "sama", "山田", "  ")).toBe("山田 様");
  });

  it("vi: an empty honorific leaves no double space", () => {
    expect(composeGreeting("vi", "", "Minh", null)).toBe("Trân trọng kính mời Minh");
  });
});
