import { readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

// User-visible text goes through t() with vi and ja messages; Vietnamese letters left in a string literal or JSX
// text mean a Japanese user sees Vietnamese. The TypeScript parser finds the text, so comments, regex literals and
// apostrophes in JSX cannot hide a string from the check.
const SRC = join(__dirname, "..");
const VI_LETTERS = /[ăâđêôơưạảãàáẹẻẽèéịỉĩìíọỏõòóụủũùúỵỷỹỳýằắặẳẵầấậẩẫềếệểễồốộổỗờớợởỡừứựửữ]/i;

// Vietnamese data, not UI text. A file maps to the variable declarations it may hold Vietnamese in, or to "*" for
// a fixtures module only tests import.
const DATA: Record<string, readonly string[] | "*"> = {
  "app/(app)/guests/guest-forms.tsx": ["HONORIFICS"],
  "lib/public/test-fixtures.ts": "*",
};

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(p);
    return /\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
  });
}

/** 1-based lines holding Vietnamese in a string, template or JSX text, outside the allowed declarations. */
function vietnameseLines(fileName: string, source: string, allowed: readonly string[] = []): number[] {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const lines = new Set<number>();
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && allowed.includes(node.name.text)) return;
    const text =
      ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateLiteralToken(node)
        ? node.text
        : ts.isJsxText(node)
          ? node.getText(file)
          : null;
    // NFC: text typed with combining marks (NFD) still matches the precomposed letters.
    if (text !== null && VI_LETTERS.test(text.normalize("NFC"))) {
      lines.add(file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return [...lines].sort((a, b) => a - b);
}

function offenders(): string[] {
  return sourceFiles(SRC).flatMap((path) => {
    const rel = relative(SRC, path).split(sep).join("/");
    const allowed = DATA[rel];
    if (allowed === "*") return [];
    const hits = vietnameseLines(path, readFileSync(path, "utf8"), allowed);
    return hits.length > 0 ? [`${rel}:${hits.join(",")}`] : [];
  });
}

describe("no hardcoded Vietnamese UI text", () => {
  it("finds text in strings, templates and JSX, never in comments", () => {
    const src = [
      'const a = "Xin chào"; // ghi chú',
      "/* đây là chú thích */ const b = `Tổng ${1} dòng`;",
      "const re = /'/; const c = 'Lưu';",
      "const d = <p>Don't {x} lưu</p>;",
      'const e = "https://example.test"; const f = "Hủy";',
      "const g = 'a\\u0323';",
      "const ok = 'Save';",
    ].join("\n");
    expect(vietnameseLines("x.tsx", src)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(vietnameseLines("x.ts", 'const g = "ạ";')).toEqual([1]);
  });

  it("skips only the allowed declarations", () => {
    const src = 'const HONORIFICS = ["anh", "chị"];\nconst label = "chị";';
    expect(vietnameseLines("x.ts", src, ["HONORIFICS"])).toEqual([2]);
  });

  it("no source file contains Vietnamese outside comments", () => {
    expect(offenders()).toEqual([]);
  });

  it("the data exceptions still exist (drop a stale entry)", () => {
    for (const rel of Object.keys(DATA)) expect(() => readFileSync(join(SRC, rel)), rel).not.toThrow();
  });
});
