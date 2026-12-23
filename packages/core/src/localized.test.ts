import { describe, expect, it } from "vitest";
import { resolveColumns } from "./export/columns.js";
import { localize } from "./localized.js";

describe("localize", () => {
  it("returns a plain string unchanged in every locale", () => {
    expect(localize("Khách mời", "ja")).toBe("Khách mời");
    expect(localize("Khách mời", "vi")).toBe("Khách mời");
  });

  it("picks the locale's entry from a record", () => {
    const label = { vi: "Khách mời", ja: "ゲスト" } as const;
    expect(localize(label, "vi")).toBe("Khách mời");
    expect(localize(label, "ja")).toBe("ゲスト");
  });

  it("throws for a record missing the locale instead of rendering a blank label", () => {
    expect(() => localize({ vi: "Khách mời" } as unknown as { vi: string; ja: string }, "ja")).toThrow(/no ja text/);
  });
});

describe("resolveColumns", () => {
  it("localizes every header and keeps key and kind", () => {
    const columns = [
      { key: "name", header: { vi: "Họ tên", ja: "氏名" } },
      { key: "party", header: "Party", kind: "number" as const },
    ];
    expect(resolveColumns(columns, "ja")).toEqual([
      { key: "name", header: "氏名" },
      { key: "party", header: "Party", kind: "number" },
    ]);
  });
});
