import { describe, expect, it, vi } from "vitest";
import { parseTheme, switchTheme, type Theme } from "./theme";

describe("parseTheme", () => {
  it("accepts the two valid values", () => {
    expect(parseTheme("light")).toBe("light");
    expect(parseTheme("dark")).toBe("dark");
  });

  it.each([undefined, "", "LIGHT", "blue", " light"])("junk value %j falls back to dark", (v) => {
    expect(parseTheme(v)).toBe("dark");
  });
});

describe("switchTheme", () => {
  const run = (persist: (t: Theme) => Promise<{ ok: boolean }>) => {
    const shown: Theme[] = [];
    const result = switchTheme({ previous: "dark", next: "light", show: (t) => shown.push(t), persist });
    return { shown, result };
  };

  it("keeps the new theme when the save succeeds", async () => {
    const { shown, result } = run(async () => ({ ok: true }));
    expect(await result).toBe("light");
    expect(shown).toEqual(["light"]);
  });

  it("shows the new theme before the save finishes", async () => {
    let release!: (r: { ok: boolean }) => void;
    const { shown, result } = run(() => new Promise((resolve) => (release = resolve)));
    expect(shown).toEqual(["light"]);
    release({ ok: true });
    await result;
  });

  it("restores the previous theme when the action rejects", async () => {
    const { shown, result } = run(vi.fn().mockRejectedValue(new Error("network")));
    expect(await result).toBe("dark");
    expect(shown).toEqual(["light", "dark"]);
  });

  it("restores the previous theme when the action reports an error", async () => {
    const { shown, result } = run(async () => ({ ok: false }));
    expect(await result).toBe("dark");
    expect(shown).toEqual(["light", "dark"]);
  });
});
