// `gen` (--write): regenerate src/generated/templates.ts, then copy assets.
// `build` (no flag): copy assets and fail if the committed generated file is stale; never writes it, so a build
// cannot hide a stale file from the registry test or race with a test reading it.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { copyAssets, generatedSource, writeIfChanged, type TemplateSource } from "./codegen.js";

const pkgDir = fileURLToPath(new URL("..", import.meta.url));
const sources: TemplateSource[] = [
  { dir: `${pkgDir}templates`, tier: "free" },
  { dir: `${pkgDir}templates-premium`, tier: "premium", optional: true },
];
const outFile = `${pkgDir}src/generated/templates.ts`;
const publicDir = `${pkgDir}../../apps/web/public/t`;

const source = generatedSource(sources);
if (process.argv.includes("--write")) {
  const changed = writeIfChanged(outFile, source);
  console.log(`invitation-templates: generated/templates.ts ${changed ? "written" : "unchanged"}`);
} else {
  let committed = "";
  try {
    committed = readFileSync(outFile, "utf8");
  } catch {
    // Missing file falls through to the stale message below.
  }
  if (committed !== source) {
    console.error(
      "invitation-templates: src/generated/templates.ts is out of date with templates/ or templates-premium/. " +
        "Run `pnpm --filter @app/invitation-templates gen` and commit the result.",
    );
    process.exit(1);
  }
}
copyAssets(sources, publicDir);
console.log("invitation-templates: assets copied to apps/web/public/t");
