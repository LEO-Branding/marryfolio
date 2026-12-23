// Deep import on purpose: ajv 8.20.0 has no exports map, so the "ajv/2020" subpath does not exist.
import { Ajv2020, type ErrorObject, type ValidateFunction } from "ajv/dist/2020.js";
import addFormatsModule, { type FormatsPlugin } from "ajv-formats";
import core from "./core.schema.json" with { type: "json" };

// CJS default-import interop differs between NodeNext (namespace) and the web app's bundler resolution
// (the function); at runtime the plugin carries `.default` pointing to itself either way.
const addFormats = (addFormatsModule as unknown as { default: FormatsPlugin }).default;

export type Family = "vn" | "jp";
/** `keyword` is the failing JSON Schema keyword (`required`, `maxLength`, ...) when ajv reported the issue. */
export type ValidationIssue = { path: string; message: string; keyword?: string };
export type ValidationResult = { ok: true } | { ok: false; issues: ValidationIssue[] };

/** Render-root keys the app injects; a couple's draft never carries them. */
export const INJECTED_KEYS = ["template", "events", "guest", "rsvp", "ui"] as const;

// Every non-standard keyword the vendored schemas use; strict mode rejects anything else.
const VOCABULARY = ["x-title", "x-source", "x-widget", "x-scope", "x-accept"];

type JsonObject = Record<string, unknown>;

/** Removes app-sourced properties from every `properties` map under `node` (and from the matching `required`). */
function stripAppSourced(node: unknown, rootKeys: ReadonlySet<string>): void {
  if (Array.isArray(node)) {
    for (const item of node) stripAppSourced(item, new Set());
    return;
  }
  if (node === null || typeof node !== "object") return;
  const schema = node as JsonObject;
  const properties = schema.properties as Record<string, { "x-source"?: unknown }> | undefined;
  const removed = new Set<string>(rootKeys);
  if (properties && typeof properties === "object") {
    for (const [key, value] of Object.entries(properties)) {
      if (removed.has(key) || value?.["x-source"] === "app") {
        removed.add(key);
        delete properties[key];
      }
    }
  }
  if (Array.isArray(schema.required)) schema.required = schema.required.filter((key) => !removed.has(key as string));
  for (const value of Object.values(schema)) stripAppSourced(value, new Set());
}

/**
 * Deep copy of `schema` without the injected root keys and without any `x-source: app` property at any depth
 * (e.g. `gift.qr`), so a draft can never store a value the app sets at render time.
 */
function draftSchema(schema: object): JsonObject {
  const copy = structuredClone(schema) as JsonObject;
  stripAppSourced(copy, new Set(INJECTED_KEYS));
  return copy;
}

const draftCore = draftSchema(core);
const compiled = new WeakMap<object, ValidateFunction>();

function compile(templateSchema: object): ValidateFunction {
  const cached = compiled.get(templateSchema);
  if (cached) return cached;
  // One instance per template schema: ajv refuses a second schema with the same $id.
  const ajv = new Ajv2020({ strict: true, allErrors: true });
  addFormats(ajv);
  ajv.addFormat("textarea", true);
  ajv.addVocabulary(VOCABULARY);
  ajv.addSchema(draftCore);
  const validate = ajv.compile(draftSchema(templateSchema));
  compiled.set(templateSchema, validate);
  return validate;
}

/** Template family from the schema's `template` const (`vn-…` / `jp-…`); the registry test pins it to meta.json. */
function familyOf(templateSchema: object): Family | null {
  const id = (templateSchema as { properties?: { template?: { const?: unknown } } }).properties?.template?.const;
  if (typeof id !== "string") return null;
  const prefix = id.split("-")[0];
  return prefix === "vn" || prefix === "jp" ? prefix : null;
}

function unescapePointer(segment: string): string {
  return segment.replace(/~1/g, "/").replace(/~0/g, "~");
}

function toIssue(error: ErrorObject): ValidationIssue {
  const parts = error.instancePath === "" ? [] : error.instancePath.slice(1).split("/").map(unescapePointer);
  const params = error.params as { missingProperty?: string; additionalProperty?: string; unevaluatedProperty?: string };
  const leaf = params.missingProperty ?? params.additionalProperty ?? params.unevaluatedProperty;
  if (leaf !== undefined) parts.push(leaf);
  return { path: parts.join("."), message: error.message ?? error.keyword, keyword: error.keyword };
}

/**
 * Validates a couple's draft content (render root minus {@link INJECTED_KEYS}) against the shared core and the
 * template schema. `family` is the wedding's market; it must match the template's family.
 */
export function validateContent(family: Family, templateSchema: object, content: unknown): ValidationResult {
  const issues: ValidationIssue[] = [];
  const templateFamily = familyOf(templateSchema);
  if (templateFamily !== family) {
    issues.push({ path: "template", message: `template family is ${templateFamily ?? "unknown"}, wedding market is ${family}` });
  }
  const validate = compile(templateSchema);
  if (!validate(content)) issues.push(...(validate.errors ?? []).map(toIssue));
  return issues.length === 0 ? { ok: true } : { ok: false, issues };
}
