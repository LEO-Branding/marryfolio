import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contrastRatio, readTokens } from "./contrast";

const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");

const TEXT_PAIRS: [string, string][] = [
  ["foreground", "background"],
  ["foreground", "card"],
  ["muted-foreground", "background"],
  ["muted-foreground", "card"],
  ["muted-foreground", "sidebar"],
  ["primary-foreground", "primary"],
  ["success", "card"],
  ["warning", "card"],
  ["destructive", "card"],
  ["info", "card"],
  ["chart-1", "card"],
  ["chart-2", "card"],
  ["chart-3", "card"],
  ["chart-4", "card"],
  ["chart-5", "card"],
  ["secondary-foreground", "secondary"],
  ["muted-foreground", "muted"],
  ["accent-foreground", "accent"],
  ["popover-foreground", "popover"],
  ["sidebar-foreground", "sidebar"],
  ["sidebar-primary-foreground", "sidebar-primary"],
  ["sidebar-accent-foreground", "sidebar-accent"],
  ["destructive-foreground", "destructive"],
];
const UI_PAIRS: [string, string][] = [
  ["input", "card"],
  ["ring", "background"],
];

describe("contrastRatio", () => {
  it("matches the value measured in DESIGN.md (Tokens, Contrast)", () => {
    expect(contrastRatio("#E7EAF0", "#0D1422")).toBeCloseTo(15.28, 1);
  });
});

describe.each([[":root"], [".dark"]] as const)("tokens in %s", (scope) => {
  const tokens = readTokens(css, scope);

  it.each(TEXT_PAIRS)("%s on %s is at least 4.5", (fg, bg) => {
    expect(tokens[fg], fg).toBeDefined();
    expect(tokens[bg], bg).toBeDefined();
    expect(contrastRatio(tokens[fg]!, tokens[bg]!)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(UI_PAIRS)("%s on %s is at least 3.0", (fg, bg) => {
    expect(contrastRatio(tokens[fg]!, tokens[bg]!)).toBeGreaterThanOrEqual(3);
  });
});

describe("print block", () => {
  it("uses the light values", () => {
    const light = readTokens(css, ":root");
    const print = readTokens(css, "print");
    expect(Object.keys(light).length).toBeGreaterThan(0);
    for (const [name, value] of Object.entries(light)) expect(print[name], name).toBe(value);
  });
});
