import { INJECTED_KEYS, coreSchema } from "@app/invitation-schema";
import type { Locale } from "@app/shared/locale";
import { ITEM_MARKER, itemIndices } from "@/lib/schema-form-names";

type Base = { key: string; label: string; required: boolean };

/** One editor control generated from a template's content schema; form names join keys with "." (`a.0.b`). */
export type FieldSpec =
  | (Base & { kind: "string" | "textarea" | "date"; maxLength?: number })
  | (Base & { kind: "boolean" })
  | (Base & { kind: "select"; options: string[] })
  /** A URL / template path in `<name>`, or an uploaded file in `<name>.fileId` (stored as `{ fileId }`). */
  | (Base & { kind: "image" })
  | (Base & { kind: "object"; fields: FieldSpec[] })
  | (Base & { kind: "array"; maxItems?: number; itemLabel: string; fields: FieldSpec[] });

type Node = Record<string, unknown>;
type Doc = { id: string | null; root: Node };

// `locale` is set when the template is chosen and shown read-only; `$schema` is an editor hint in samples.
const ROOT_SKIP = new Set<string>([...INJECTED_KEYS, "$schema", "locale"]);

const isNode = (v: unknown): v is Node => typeof v === "object" && v !== null && !Array.isArray(v);

function pointer(root: Node, fragment: string): Node {
  let cur: unknown = root;
  for (const raw of fragment.split("/").slice(1)) {
    const part = raw.replace(/~1/g, "/").replace(/~0/g, "~");
    cur = isNode(cur) && Object.hasOwn(cur, part) ? cur[part] : undefined;
  }
  if (!isNode(cur)) throw new Error(`schema pointer not found: #${fragment}`);
  return cur;
}

class Walker {
  private readonly docs = new Map<string, Node>();

  constructor(
    private readonly locale: Locale,
    extra: Node[],
  ) {
    for (const doc of [coreSchema as Node, ...extra]) {
      if (typeof doc.$id === "string") this.docs.set(doc.$id, doc);
    }
  }

  /** `node` with its `$ref` followed; keywords next to the `$ref` (e.g. `x-title`) win over the target's. */
  resolve(node: Node, doc: Doc): { node: Node; doc: Doc } {
    const ref = node.$ref;
    if (typeof ref !== "string") return { node, doc };
    const [docPart = "", fragment = ""] = ref.split("#");
    let target = doc;
    if (docPart !== "") {
      const id = doc.id === null ? docPart : new URL(docPart, doc.id).href;
      const root = this.docs.get(id);
      if (!root) throw new Error(`unresolved schema $ref: ${ref}`);
      target = { id, root };
    }
    const resolved = this.resolve(fragment === "" ? target.root : pointer(target.root, fragment), target);
    const siblings = { ...node };
    delete siblings.$ref;
    return { node: { ...resolved.node, ...siblings }, doc: resolved.doc };
  }

  label(node: Node, key: string): string {
    const titles = node["x-title"];
    if (isNode(titles) && typeof titles[this.locale] === "string") return titles[this.locale] as string;
    if (typeof node.title === "string") return node.title;
    if (typeof node.description === "string") return node.description;
    return key;
  }

  /** Properties and required keys of an object schema, `allOf` parts first (the shared core before the template). */
  shape(node: Node, doc: Doc): { properties: [string, Node, Doc][]; required: Set<string> } {
    const properties: [string, Node, Doc][] = [];
    const required = new Set<string>();
    const add = (n: Node, d: Doc) => {
      if (Array.isArray(n.allOf)) {
        for (const part of n.allOf) {
          if (!isNode(part)) continue;
          const r = this.resolve(part, d);
          add(r.node, r.doc);
        }
      }
      if (isNode(n.properties)) {
        for (const [key, child] of Object.entries(n.properties)) {
          if (isNode(child) && !properties.some(([k]) => k === key)) properties.push([key, child, d]);
        }
      }
      if (Array.isArray(n.required)) for (const k of n.required) if (typeof k === "string") required.add(k);
    };
    add(node, doc);
    return { properties, required };
  }

  fields(node: Node, doc: Doc, skip: Set<string>): FieldSpec[] {
    const { properties, required } = this.shape(node, doc);
    const out: FieldSpec[] = [];
    for (const [key, child, childDoc] of properties) {
      if (skip.has(key)) continue;
      const field = this.field(key, child, childDoc, required.has(key));
      if (field) out.push(field);
    }
    return out;
  }

  field(key: string, raw: Node, rawDoc: Doc, required: boolean): FieldSpec | null {
    const { node, doc } = this.resolve(raw, rawDoc);
    if (node["x-source"] === "app" || "const" in node) return null;
    const base = { key, label: this.label(node, key), required };
    if (node["x-widget"] === "image") return { ...base, kind: "image" };
    if (Array.isArray(node.enum) && node.enum.every((v) => typeof v === "string")) {
      return { ...base, kind: "select", options: node.enum as string[] };
    }
    if (node.type === "boolean") return { ...base, kind: "boolean" };
    if (node.type === "string") {
      const kind = node["x-widget"] === "multiline" || node.format === "textarea" ? "textarea" : node.format === "date" ? "date" : "string";
      return typeof node.maxLength === "number" ? { ...base, kind, maxLength: node.maxLength } : { ...base, kind };
    }
    if (node.type === "object" || isNode(node.properties)) {
      return { ...base, kind: "object", fields: this.fields(node, doc, new Set()) };
    }
    if (node.type === "array" && isNode(node.items)) {
      const item = this.resolve(node.items, doc);
      if (item.node.type !== "object" && !isNode(item.node.properties)) return null;
      const array = { ...base, kind: "array" as const, itemLabel: this.label(item.node, key), fields: this.fields(item.node, item.doc, new Set()) };
      return typeof node.maxItems === "number" ? { ...array, maxItems: node.maxItems } : array;
    }
    return null;
  }
}

/**
 * Editor fields for a template content schema: string, multiline (`x-widget: multiline` or `format: "textarea"`),
 * date, enum (select), boolean, image (`x-widget: image`), nested objects and arrays of objects. `$ref`s into the
 * vendored core resolve. Labels: `x-title[locale]`, else `title`, else `description`. App-injected keys, `$schema`
 * and `locale` are not fields.
 */
export function schemaToFields(schema: object, locale: Locale): FieldSpec[] {
  const root = schema as Node;
  const walker = new Walker(locale, [root]);
  return walker.fields(root, { id: typeof root.$id === "string" ? root.$id : null, root }, ROOT_SKIP);
}

const cleanText = (v: FormDataEntryValue | null): string =>
  typeof v === "string" ? v.replace(/\r\n?/g, "\n").trim() : "";

/** Content path of an array item (`families.0`) → its form name (`families.2`); filled while reading. */
type ItemPaths = Map<string, string>;

function readFields(
  fields: FieldSpec[],
  form: FormData,
  names: string[],
  prefix: string,
  contentPrefix: string,
  items: ItemPaths,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    const name = prefix + f.key;
    switch (f.kind) {
      case "boolean":
        out[f.key] = form.get(name) !== null;
        break;
      case "image": {
        const fileId = cleanText(form.get(`${name}.fileId`));
        const url = cleanText(form.get(name));
        if (fileId !== "") out[f.key] = { fileId };
        else if (url !== "") out[f.key] = url;
        break;
      }
      case "object":
        out[f.key] = readFields(f.fields, form, names, `${name}.`, `${contentPrefix}${f.key}.`, items);
        break;
      case "array":
        out[f.key] = itemIndices(names, name).map((i, position) => {
          const contentItem = `${contentPrefix}${f.key}.${position}`;
          items.set(contentItem, `${name}.${i}`);
          return readFields(f.fields, form, names, `${name}.${i}.`, `${contentItem}.`, items);
        });
        break;
      default: {
        // Blank is absent, so a required field reports "required" instead of passing as "".
        const v = cleanText(form.get(name));
        if (v !== "") out[f.key] = v;
      }
    }
  }
  return out;
}

/**
 * The content a generated form posts, plus `formName`, which maps a content path (as validation reports it) back
 * to the input name it came from. They differ once a row is removed: rows are compacted into array positions,
 * while inputs keep their row index (`families.2.label` posts as content `families.1.label`).
 */
export function readForm(
  fields: FieldSpec[],
  form: FormData,
): { content: Record<string, unknown>; formName: (contentPath: string) => string } {
  const items: ItemPaths = new Map();
  const content = readFields(fields, form, [...new Set(form.keys())], "", "", items);
  const formName = (contentPath: string): string => {
    let contentAt = "";
    let nameAt = "";
    for (const segment of contentPath.split(".")) {
      contentAt = contentAt === "" ? segment : `${contentAt}.${segment}`;
      nameAt = items.get(contentAt) ?? (nameAt === "" ? segment : `${nameAt}.${segment}`);
    }
    return nameAt;
  };
  return { content, formName };
}

/** The content object a generated form posts; array rows are taken in index order, so removed rows just vanish. */
export function formDataToContent(fields: FieldSpec[], form: FormData): Record<string, unknown> {
  return readForm(fields, form).content;
}

/** The inverse of {@link formDataToContent}: form entries (name, value) that post `content` back. */
export function contentToFormValues(fields: FieldSpec[], content: object): [string, string][] {
  const out: [string, string][] = [];
  const walk = (fs: FieldSpec[], obj: unknown, prefix: string) => {
    const values = isNode(obj) ? obj : {};
    for (const f of fs) {
      const name = prefix + f.key;
      const v = values[f.key];
      switch (f.kind) {
        case "boolean":
          if (v === true) out.push([name, "on"]);
          break;
        case "image":
          if (typeof v === "string") out.push([name, v]);
          else if (isNode(v) && typeof v.fileId === "string") out.push([`${name}.fileId`, v.fileId]);
          break;
        case "object":
          walk(f.fields, v, `${name}.`);
          break;
        case "array":
          if (Array.isArray(v)) {
            v.forEach((item, i) => {
              out.push([`${name}.${i}.${ITEM_MARKER}`, "1"]);
              walk(f.fields, item, `${name}.${i}.`);
            });
          }
          break;
        default:
          if (typeof v === "string") out.push([name, v]);
      }
    }
  };
  walk(fields, content, "");
  return out;
}

/**
 * Human label of the field at a dotted content path (`gallery.1.image`), parents joined with " › "; array rows read
 * "<item label> <n>". Null when the path is not a field of `fields`.
 */
export function fieldLabelAtPath(fields: FieldSpec[], path: string): string | null {
  return resolveFieldAtPath(fields, path)?.label ?? null;
}

/** True when the dotted content path is an image field; other asset strings (default music) are not sample images. */
export function imageFieldAtPath(fields: FieldSpec[], path: string): boolean {
  return resolveFieldAtPath(fields, path)?.field.kind === "image";
}

function resolveFieldAtPath(fields: FieldSpec[], path: string): { label: string; field: FieldSpec } | null {
  const labels: string[] = [];
  let level: FieldSpec[] = fields;
  let last: FieldSpec | null = null;
  const parts = path.split(".");
  for (let i = 0; i < parts.length; i++) {
    const f = level.find((x) => x.key === parts[i]);
    if (!f) return null;
    last = f;
    if (f.kind === "array") {
      const idx = Number(parts[i + 1]);
      if (!Number.isInteger(idx)) return null;
      labels.push(`${f.label} ${idx + 1}`);
      level = f.fields;
      i++;
    } else {
      labels.push(f.label);
      level = f.kind === "object" ? f.fields : [];
    }
  }
  return last === null ? null : { label: labels.join(" › "), field: last };
}
