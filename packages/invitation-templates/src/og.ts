import { parse, serialize, type DefaultTreeAdapterTypes } from "parse5";

type Node = DefaultTreeAdapterTypes.ChildNode | DefaultTreeAdapterTypes.ParentNode;
type Element = DefaultTreeAdapterTypes.Element;

// Open Graph properties whose value is a URL; og:title and friends are text and must stay as they are.
const URL_PROPERTIES = new Set([
  "og:url",
  "og:image",
  "og:image:url",
  "og:image:secure_url",
  "og:audio",
  "og:audio:url",
  "og:audio:secure_url",
  "og:video",
  "og:video:url",
  "og:video:secure_url",
]);

const isElement = (node: Node): node is Element => "tagName" in node;

function* elements(node: Node): Generator<Element> {
  if (isElement(node)) yield node;
  if ("childNodes" in node) for (const child of node.childNodes) yield* elements(child);
}

/**
 * Makes relative Open Graph URLs absolute on a rendered public page: link-preview crawlers (Facebook, Zalo, LINE)
 * neither resolve relative URLs nor honour `<base href>`. An absolute path (`/api/public/files/<id>`) resolves
 * against `baseUrl`, anything else against the template folder `/t/<templateId>/`, as the page itself does.
 */
export function absoluteOgUrls(html: string, opts: { baseUrl: string; templateId: string }): string {
  const base = opts.baseUrl.replace(/\/+$/, "");
  const templateBase = `${base}/t/${encodeURIComponent(opts.templateId)}/`;
  const document = parse(html);
  for (const el of elements(document)) {
    if (el.tagName !== "meta") continue;
    const property = el.attrs.find((a) => a.name === "property")?.value.trim().toLowerCase() ?? "";
    if (!URL_PROPERTIES.has(property)) continue;
    const content = el.attrs.find((a) => a.name === "content");
    const value = content?.value.trim() ?? "";
    // Absolute and scheme-relative values are left alone (the renderer's allowlist has already vetted them).
    if (!content || value === "" || value.startsWith("//") || /^[a-z][a-z0-9+.-]*:/i.test(value)) continue;
    content.value = value.startsWith("/") ? base + value : new URL(value, templateBase).href;
  }
  return serialize(document);
}
