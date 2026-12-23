import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "..");

function tsxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return tsxFiles(p);
    return e.name.endsWith(".tsx") ? [p] : [];
  });
}

// Browsers compile an input's `pattern` with the `v` flag, where an unescaped `-` at the end of a class is a syntax
// error. The browser then logs it and silently skips the check, so the field accepts anything.
describe("HTML pattern attributes", () => {
  const found = tsxFiles(SRC).flatMap((file) =>
    [...readFileSync(file, "utf8").matchAll(/\bpattern="([^"]*)"/g)].map((m) => ({
      where: relative(SRC, file),
      pattern: m[1]!,
    })),
  );

  it("finds the patterns it checks", () => {
    expect(found.length).toBeGreaterThan(0);
  });

  it.each(found)("$where: $pattern compiles with the v flag", ({ pattern }) => {
    expect(() => new RegExp(`^(?:${pattern})$`, "v")).not.toThrow();
  });
});
