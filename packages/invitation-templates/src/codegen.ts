// Build-time codegen: the runtime never reads templates/ from disk (Next standalone would not trace it), so
// template HTML and JSON are compiled into src/generated/templates.ts and the files a page loads by relative URL
// are copied to apps/web/public/t/<id>/.
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { LOCALES, isLocale } from "@app/shared/locale";
import { PRINT_FORMATS, isPrintFormat, type PrintFormat } from "./print-formats.js";
import type { Template, TemplatePrint, TemplateTier } from "./registry.js";

/** A folder of templates and the tier everything in it gets. Only an `optional` folder may be absent. */
export type TemplateSource = { dir: string; tier: TemplateTier; optional?: boolean };

export const REQUIRED_FILES = [
  "template.html",
  "style.css",
  "invite.js",
  "meta.json",
  "LICENSES.md",
  "content.schema.json",
  "content.sample.json",
] as const;

/** Every template folder (any non-dot directory), sorted. */
export function templateDirs(templatesDir: string): string[] {
  return readdirSync(templatesDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith("."))
    .map((d) => d.name)
    .sort();
}

/** Problems that make a folder unusable as a template; empty when it is complete. */
export function missingFiles(dir: string): string[] {
  const missing: string[] = REQUIRED_FILES.filter((f) => !existsSync(join(dir, f)));
  if (!existsSync(join(dir, "assets")) || !statSync(join(dir, "assets")).isDirectory()) missing.push("assets/");
  return missing;
}

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, "utf8"));
}

export function loadTemplate(templatesDir: string, id: string, tier: TemplateTier = "free"): Template {
  const dir = join(templatesDir, id);
  const missing = missingFiles(dir);
  if (missing.length > 0) throw new Error(`template ${id}: missing ${missing.join(", ")}`);

  const meta = readJson(join(dir, "meta.json")) as {
    id?: unknown;
    family?: unknown;
    locales?: unknown;
    secondaryLocale?: unknown;
    name?: Record<string, unknown>;
    preview?: { desktop?: unknown };
    print?: { entry?: unknown; formats?: unknown; shared?: unknown };
  };
  const problems: string[] = [];
  let print: TemplatePrint | null = null;
  if (meta.print !== undefined) {
    const { entry, formats, shared } = meta.print;
    if (typeof entry !== "string" || !existsSync(join(dir, entry))) problems.push(`meta.print.entry ${String(entry)} missing`);
    if (!existsSync(join(dir, "print.sample.json"))) problems.push("print.sample.json missing");
    if (!Array.isArray(formats) || formats.length === 0 || !formats.every(isPrintFormat)) {
      problems.push(`meta.print.formats must be a non-empty subset of ${PRINT_FORMATS.join(", ")}`);
    }
    if (shared !== undefined && typeof shared !== "boolean") problems.push("meta.print.shared must be a boolean");
    if (problems.length === 0) {
      print = {
        html: readFileSync(join(dir, entry as string), "utf8"),
        formats: formats as PrintFormat[],
        sample: readJson(join(dir, "print.sample.json")) as object,
        shared: shared === true,
      };
    }
  }
  if (meta.id !== id) problems.push(`meta.id ${String(meta.id)} differs from the folder name`);
  if (meta.family !== "vn" && meta.family !== "jp") problems.push("meta.family must be vn or jp");
  if (!Array.isArray(meta.locales) || meta.locales.length === 0 || !meta.locales.every(isLocale)) {
    problems.push(`meta.locales must be a non-empty subset of ${LOCALES.join(", ")}`);
  }
  const secondary = meta.secondaryLocale;
  if (secondary !== undefined) {
    if (!isLocale(secondary)) problems.push(`meta.secondaryLocale must be one of ${LOCALES.join(", ")}`);
    else if (Array.isArray(meta.locales) && meta.locales.includes(secondary)) problems.push("meta.secondaryLocale must not be in meta.locales");
  }
  if (!LOCALES.every((l) => typeof meta.name?.[l] === "string")) problems.push(`meta.name needs ${LOCALES.join(" and ")}`);
  if (typeof meta.preview?.desktop !== "string") problems.push("meta.preview.desktop missing");
  if (problems.length > 0) throw new Error(`template ${id}: ${problems.join("; ")}`);

  return {
    id,
    tier,
    family: meta.family as Template["family"],
    locales: meta.locales as Template["locales"],
    secondaryLocale: isLocale(secondary) ? secondary : null,
    name: Object.fromEntries(LOCALES.map((l) => [l, meta.name![l] as string])) as Template["name"],
    previewPath: `/t/${id}/${meta.preview!.desktop as string}`,
    html: readFileSync(join(dir, "template.html"), "utf8"),
    schema: readJson(join(dir, "content.schema.json")) as object,
    sample: readJson(join(dir, "content.sample.json")) as object,
    print,
  };
}

/**
 * Every template of every source, sorted by id. An optional source folder that does not exist is skipped (an
 * edition without premium templates has no such folder); an id in two folders is an error, since ids are global.
 */
function sourceEntries(sources: readonly TemplateSource[]): { id: string; source: TemplateSource }[] {
  const byId = new Map<string, TemplateSource>();
  for (const source of sources) {
    if (!existsSync(source.dir)) {
      if (source.optional) continue;
      throw new Error(`template folder missing: ${source.dir}`);
    }
    for (const id of templateDirs(source.dir)) {
      const other = byId.get(id);
      if (other) throw new Error(`duplicate template id ${id}: ${join(other.dir, id)} and ${join(source.dir, id)}`);
      byId.set(id, source);
    }
  }
  return [...byId].map(([id, source]) => ({ id, source })).sort((a, b) => (a.id < b.id ? -1 : 1));
}

export function generatedSource(sources: readonly TemplateSource[]): string {
  const templates = sourceEntries(sources).map(({ id, source }) => loadTemplate(source.dir, id, source.tier));
  return [
    "// Generated by `pnpm --filter @app/invitation-templates gen` from templates/. Do not edit.",
    'import type { Template } from "../registry.js";',
    "",
    `export const TEMPLATES: readonly Template[] = ${JSON.stringify(templates, null, 2)};`,
    "",
  ].join("\n");
}

/** Used by `gen` only; skips the write when nothing changed, so an unchanged run leaves the committed file untouched. */
export function writeIfChanged(file: string, content: string): boolean {
  if (existsSync(file) && readFileSync(file, "utf8") === content) return false;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
  return true;
}

/** Replaces `outDir` with each template's `assets/` plus its root-level `.css` / `.js` files. */
export function copyAssets(sources: readonly TemplateSource[], outDir: string): void {
  rmSync(outDir, { recursive: true, force: true });
  for (const { id, source } of sourceEntries(sources)) {
    const src = join(source.dir, id);
    const dest = join(outDir, id);
    cpSync(join(src, "assets"), join(dest, "assets"), { recursive: true });
    for (const file of readdirSync(src)) {
      if (/\.(css|js)$/.test(file)) cpSync(join(src, file), join(dest, file));
    }
  }
}
