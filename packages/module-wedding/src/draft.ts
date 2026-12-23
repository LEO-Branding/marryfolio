import { INJECTED_KEYS, coreSchema } from "@app/invitation-schema";
import type { Template } from "@app/invitation-templates";
import { jsonEqual } from "./sample-text.js";

type JsonObject = Record<string, unknown>;

// `$schema` is the editor hint the template samples carry; it is not invitation content.
const NOT_CONTENT = new Set<string>([...INJECTED_KEYS, "$schema"]);

const isObject = (v: unknown): v is JsonObject => typeof v === "object" && v !== null && !Array.isArray(v);

/** Shallow copy of `content` without the render-root keys the app injects. */
export function stripInjected(content: object): JsonObject {
  return Object.fromEntries(Object.entries(content).filter(([key]) => !NOT_CONTENT.has(key)));
}

/** `jsonEqual`, except that `""` and an absent key are the same: a form saves an untouched text field as `""`. */
function looseEqual(a: unknown, b: unknown): boolean {
  const blank = (v: unknown) => v === undefined || v === "";
  if (blank(a) || blank(b)) return blank(a) && blank(b);
  if (isObject(a) && isObject(b)) {
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => looseEqual(a[k], b[k]));
  }
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => looseEqual(v, b[i]));
  return jsonEqual(a, b);
}

const requiredOf = (schema: object): string[] => {
  const req = (schema as { required?: unknown }).required;
  return Array.isArray(req) ? req.filter((k): k is string => typeof k === "string") : [];
};

/**
 * The draft after the couple picks `tpl`: their own content is kept; `locale` is set (the wedding's default locale
 * when the template supports it, else the template's first locale); `labels` takes the template's key set, keeping
 * the couple's wording where a key exists; any other required root key the draft lacks comes from the sample.
 */
export function seedDraft(
  current: unknown,
  tpl: Pick<Template, "locales" | "schema" | "sample">,
  defaultLocale: string,
  previous?: Pick<Template, "sample">,
): JsonObject {
  const draft = isObject(current) ? stripInjected(current) : {};
  const sample = stripInjected(tpl.sample);
  const locale = (tpl.locales as string[]).includes(defaultLocale) ? defaultLocale : tpl.locales[0];
  const out: JsonObject = { ...draft, locale };

  // A value still equal to the previous template's sample was never edited, so it follows the switch.
  const prevSample = previous ? stripInjected(previous.sample) : {};
  const untouched = (own: JsonObject, prev: JsonObject, key: string) =>
    previous !== undefined && looseEqual(own[key], prev[key]);
  for (const key of Object.keys(draft)) {
    if (key !== "labels" && key !== "locale" && key in sample && untouched(draft, prevSample, key)) out[key] = structuredClone(sample[key]);
  }

  if (isObject(sample.labels)) {
    const own = isObject(draft.labels) ? draft.labels : {};
    const prevLabels = isObject(prevSample.labels) ? prevSample.labels : {};
    out.labels = Object.fromEntries(
      Object.entries(sample.labels).map(([key, value]) => [
        key,
        typeof own[key] === "string" && !untouched(own, prevLabels, key) ? own[key] : value,
      ]),
    );
  }
  for (const key of [...requiredOf(coreSchema), ...requiredOf(tpl.schema)]) {
    if (NOT_CONTENT.has(key) || key in out || !(key in sample)) continue;
    out[key] = structuredClone(sample[key]);
  }
  return out;
}
