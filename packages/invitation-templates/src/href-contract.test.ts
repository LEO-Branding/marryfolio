import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { templateDirs } from "./codegen.js";

// The renderer rewrites fragment-only <a>/<area> hrefs to "<pageHref>#frag" (render.ts, pageHref). Template scripts
// must therefore never read or compare an anchor's href; they key on classes, ids and location.hash instead.
// An edition without premium templates has no templates-premium folder.
const ROOTS = ["templates", "templates-premium"].map((d) => join(import.meta.dirname, "..", d)).filter((d) => existsSync(d));
const HREF_READERS = [/getAttribute\(\s*["']href["']/, /\[href[\^$*|~]?=/, /\.href\s*(===?|!==?)/, /\.href\.(startsWith|endsWith|indexOf|includes|slice|match)/];
// Exempt lines per "<id>/<file>", kept beside the templates they belong to. Only an in-place scroll handler qualifies:
// it is a no-op once hrefs carry the page path (the browser then jumps natively) and still works for a page rendered
// without pageHref. Any other href read in that file still fails, and a re-vendor that changes a line fails here.
const KNOWN_HANDLER: Record<string, string[]> = Object.assign(
  {},
  ...ROOTS.map((root) => join(root, "known-href-handlers.json"))
    .filter((f) => existsSync(f))
    .map((f) => JSON.parse(readFileSync(f, "utf8")) as Record<string, string[]>),
);

function scripts(root: string, dir: string, file: string): string[] {
  const text = readFileSync(join(root, dir, file), "utf8");
  if (file.endsWith(".js")) return [text];
  return [...text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]!);
}

describe("vendored template scripts do not depend on an anchor's href value", () => {
  for (const [root, dir] of ROOTS.flatMap((r) => templateDirs(r).map((d) => [r, d] as const))) {
    for (const file of ["invite.js", "template.html"]) {
      it(`${dir}/${file}`, () => {
        let code: string;
        try {
          code = scripts(root, dir, file).join("\n");
        } catch {
          return; // template has no such file
        }
        for (const line of KNOWN_HANDLER[`${dir}/${file}`] ?? []) {
          expect(code, "known handler changed: " + line).toContain(line);
          code = code.replace(line, "");
        }
        for (const re of HREF_READERS) expect(code, String(re)).not.toMatch(re);
      });
    }
  }
});
