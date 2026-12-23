// Production renderer for the invitation marker contract (spec "Templates and schema", the templates package docs/CONTRACT.md).
// This is the XSS boundary: user content only ever lands as text nodes or as allowlisted, validated attributes.
import type { Locale } from "@app/shared/locale";
import { parse, serialize, type DefaultTreeAdapterTypes } from "parse5";
import { qrSvgPath } from "./qr.js";
import type { Template } from "./registry.js";

type Element = DefaultTreeAdapterTypes.Element;
type ParentNode = DefaultTreeAdapterTypes.ParentNode;
type ChildNode = DefaultTreeAdapterTypes.ChildNode;

export type RenderEvent = {
  id: string;
  kind: "vn_an_hoi" | "vn_vu_quy" | "vn_thanh_hon" | "vn_tiec_cuoi" | "jp_kyoshiki" | "jp_hiroen" | "jp_nijikai" | "other";
  kindLabel: string;
  title: string;
  startsAt: string;
  doorsAt: string | null;
  venueName: string;
  address: string;
  mapUrl?: string;
  notes?: string;
  rsvpEnabled: boolean;
  display: {
    day: string;
    month: string;
    year: string;
    /** Two-digit day and month in the event's time zone; the print layout of some templates falls back to `date` without them. */
    dd: string;
    mm: string;
    weekday: string;
    date: string;
    time: string;
    /** "" when doorsAt is null. */
    doorsTime: string;
    startLabel: string;
  };
  lunar: { day: string; month: string; leap: boolean; yearName: string; label: string } | null;
  rokuyo: string | null;
  /** The same event in the template's secondary locale; set only when the template declares one. */
  alt?: { locale: Locale; kindLabel: string; display: RenderEvent["display"] } | null;
};

export type RenderRsvp = {
  enabled: boolean;
  askAddress: boolean;
  deadline: string | null;
  deadlineLabel: string | null;
  closed: boolean;
  submitted: boolean;
  status: "ok" | "closed" | "invalid" | null;
  statusMessage: string | null;
};

export const UI_RSVP_KEYS = [
  "title",
  "attending",
  "attendingYes",
  "attendingNo",
  "events",
  "adults",
  "children",
  "dietary",
  "message",
  "contact",
  "furigana",
  "postalCode",
  "address",
  "submit",
  "thanks",
  "closed",
  "invalid",
  "networkError",
  "deadline",
] as const;
export type UiRsvpKey = (typeof UI_RSVP_KEYS)[number];

export type RenderGuest = { name: string; greeting: string; partyCap: number };

export type RenderData = {
  /** The couple's draft or published content (no app-injected keys). */
  content: object;
  events: RenderEvent[];
  rsvp: RenderRsvp;
  guest: RenderGuest | null;
  ui: { rsvp: Record<UiRsvpKey, string> };
  /** RSVP POST URL; null removes every `data-action="rsvp"` element. */
  rsvpAction: string | null;
  /** `/t/<templateId>/`, injected as `<base href>`. */
  baseHref: string;
  /** The guest's VietQR payload for `gift.qr` (`data-qr`); `""` when there is none. Always overwrites stored content. */
  giftQr: string;
};

export const UI_PRINT_KEYS = ["code", "inviteQr", "giftQr", "giftQrNote"] as const;
export type UiPrintKey = (typeof UI_PRINT_KEYS)[number];

export type RenderOptions = {
  /** Builds the URL for an uploaded image; receives the file id URI-component-encoded. Trusted output. */
  fileUrl: (fileId: string) => string;
  /**
   * The app path of the page being rendered (`/i/<slug>`, `/g/<token>?lang=ja`). The injected `<base href>` would send a
   * bare `#frag` link to `/t/<id>/#frag`, so fragment-only `<a>`/`<area>` links become `<pageHref>#frag`. Absent: they
   * stay as written (print cards have no page URL and no in-page links).
   */
  pageHref?: string;
};

export type RenderResult = { html: string; unresolved: string[] };

const ATTR_ALLOWLIST = new Set(["src", "href", "alt", "content", "datetime", "value", "max"]);
// User-controlled URLs only on elements where they navigate or load media, never script/style/frame sources.
const URL_ATTR_ELEMENTS: Record<string, Set<string>> = {
  src: new Set(["img", "audio", "video", "source", "track"]),
  href: new Set(["a", "area"]),
};
// The serializer writes these elements' text verbatim (or the browser runs it), so user text never goes in.
const RAW_TEXT_ELEMENTS = new Set(["script", "style", "xmp", "iframe", "noembed", "noframes", "plaintext", "noscript", "template"]);
const URL_SCHEMES = new Set(["http", "https", "tel", "mailto"]);
const PUBLIC_FILES = "/api/public/files/";
// Same depth as the injected `<base href="/t/<id>/">`, so dot segments resolve here exactly as in the page.
const DUMMY_ORIGIN = "http://h.invalid";
const DUMMY_BASE = `${DUMMY_ORIGIN}/t/_/`;
const MISSING = Symbol("missing");
const SVG_NS = "http://www.w3.org/2000/svg";
// Trusted, app-set attributes on <html> (print format and bleed); never derived from content.
const HTML_ATTR_RE = /^data-print-[a-z-]+$/;
// App-supplied page path: a single leading "/", no scheme, no authority ("//"), no backslash, control character or fragment.
// eslint-disable-next-line no-control-regex
const PAGE_HREF_RE = /^\/(?![/\\])[^\u0000-\u0020\u007f\\#]*$/;

/**
 * URL allowlist: http(s), tel, mailto, or a scheme-less path that resolves (against the template base) to a template
 * asset under `/t/<id>/` or to `/api/public/files/...`. Control characters and backslashes are rejected outright:
 * browsers drop tab/newline inside a scheme (`java\tscript:`) and read `\` as `/`.
 */
export function isAllowedUrl(raw: string): boolean {
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\\]/.test(raw)) return false;
  const value = raw.trim();
  if (value === "") return false;
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(value);
  if (scheme) return URL_SCHEMES.has(scheme[1]!.toLowerCase());
  // Resolving normalizes `..` and `%2e%2e` the way the browser will, so relative values cannot climb out of the
  // template folder into app routes (`/admin`, private `/api/files/`, `/g/<token>`).
  const resolved = new URL(value, DUMMY_BASE);
  if (resolved.origin !== DUMMY_ORIGIN) return false;
  if (value.startsWith("/")) return resolved.pathname.startsWith(PUBLIC_FILES);
  return resolved.pathname.startsWith("/t/_/") || resolved.pathname.startsWith(PUBLIC_FILES);
}

const isElement = (node: ChildNode | ParentNode): node is Element => "tagName" in node;

function getAttr(el: Element, name: string): string | null {
  return el.attrs.find((a) => a.name === name)?.value ?? null;
}
function setAttr(el: Element, name: string, value: string): void {
  const existing = el.attrs.find((a) => a.name === name);
  if (existing) existing.value = value;
  else el.attrs.push({ name, value });
}
function removeAttr(el: Element, name: string): void {
  el.attrs = el.attrs.filter((a) => a.name !== name);
}
function detach(node: ChildNode): void {
  const parent = node.parentNode;
  if (!parent) return;
  parent.childNodes.splice(parent.childNodes.indexOf(node), 1);
  node.parentNode = null;
}
function setText(el: Element, value: string): void {
  for (const child of el.childNodes) child.parentNode = null;
  el.childNodes = value === "" ? [] : [{ nodeName: "#text", value, parentNode: el }];
}
/**
 * Replaces `el`'s children with the QR for `value`, built as nodes from numbers only (the text feeds the encoder
 * and never reaches the markup). Anything but a non-empty string leaves `el` empty.
 */
function setQr(el: Element, value: unknown): void {
  for (const child of el.childNodes) child.parentNode = null;
  el.childNodes = [];
  const qr = typeof value === "string" ? qrSvgPath(value) : null;
  if (qr === null) return;
  const ns = SVG_NS as Element["namespaceURI"];
  const svg: Element = {
    nodeName: "svg",
    tagName: "svg",
    namespaceURI: ns,
    attrs: [
      { name: "xmlns", value: SVG_NS },
      { name: "viewBox", value: `0 0 ${qr.size} ${qr.size}` },
      { name: "shape-rendering", value: "crispEdges" },
      { name: "role", value: "img" },
    ],
    childNodes: [],
    parentNode: el,
  };
  const path: Element = {
    nodeName: "path",
    tagName: "path",
    namespaceURI: ns,
    attrs: [
      { name: "fill", value: "currentColor" },
      { name: "d", value: qr.d },
    ],
    childNodes: [],
    parentNode: svg,
  };
  svg.childNodes.push(path);
  el.childNodes.push(svg);
}
function cloneNode<T extends ChildNode>(node: T, parent: ParentNode): T {
  const copy = { ...node, parentNode: parent } as T;
  if (isElement(copy)) {
    copy.attrs = copy.attrs.map((a) => ({ ...a }));
    copy.childNodes = copy.childNodes.map((child) => cloneNode(child, copy));
  }
  return copy;
}

type Scope = { item: unknown; inRepeat: boolean };

/** Renders template HTML against an arbitrary render root (the marker rules; {@link renderInvitation} builds the root). */
export function renderHtml(
  html: string,
  root: object,
  opts: RenderOptions & { rsvpAction: string | null; baseHref: string | null; htmlAttrs?: Record<string, string> },
): RenderResult {
  if (opts.pageHref !== undefined && !PAGE_HREF_RE.test(opts.pageHref)) {
    throw new Error("renderHtml: pageHref must be an app path starting with a single \"/\"");
  }
  const htmlAttrs = Object.entries(opts.htmlAttrs ?? {});
  for (const [name] of htmlAttrs) {
    if (!HTML_ATTR_RE.test(name)) throw new Error(`renderHtml: htmlAttrs key ${name} is not a data-print-* attribute`);
  }
  const document = parse(html);
  const unresolved = new Set<string>();

  const resolve = (rawPath: string, scope: Scope): unknown => {
    const path = rawPath.trim();
    const relative = path === "@" || path.startsWith("@.");
    if (relative && !scope.inRepeat) {
      unresolved.add(path);
      return MISSING;
    }
    if (path === "@") return scope.item;
    let cur: unknown = relative ? scope.item : root;
    for (const part of (relative ? path.slice(2) : path).split(".")) {
      // Own properties only: a template path must never reach Object.prototype (`constructor`, `__proto__`).
      if (cur === null || typeof cur !== "object" || !Object.hasOwn(cur, part)) {
        unresolved.add(path);
        return MISSING;
      }
      cur = (cur as Record<string, unknown>)[part];
    }
    return cur;
  };

  const truthy = (expr: string, scope: Scope): boolean => {
    const trimmed = expr.trim();
    const negate = trimmed.startsWith("!");
    const v = resolve(negate ? trimmed.slice(1) : trimmed, scope);
    const t = !(v === MISSING || v === null || v === undefined || v === false || v === "" || (Array.isArray(v) && v.length === 0));
    return negate ? !t : t;
  };

  const toText = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

  /** URL attribute value, or null when it must be dropped. */
  const toUrl = (v: unknown): string | null => {
    if (v !== null && typeof v === "object" && !Array.isArray(v) && Object.hasOwn(v, "fileId")) {
      const id = (v as { fileId: unknown }).fileId;
      return typeof id === "string" && id !== "" ? opts.fileUrl(encodeURIComponent(id)) : null;
    }
    const s = toText(v);
    return isAllowedUrl(s) ? s : null;
  };

  const applyAttributes = (el: Element, scope: Scope): void => {
    for (const { name, value: path } of [...el.attrs]) {
      if (!name.startsWith("data-field-")) continue;
      const target = name.slice("data-field-".length);
      if (!ATTR_ALLOWLIST.has(target)) continue;
      const v = resolve(path, scope);

      if (target === "src" || target === "href") {
        if (!URL_ATTR_ELEMENTS[target]!.has(el.tagName)) continue;
        const url = toUrl(v);
        if (url === null) removeAttr(el, target);
        else setAttr(el, target, url);
        continue;
      }
      if (target === "content" && el.tagName === "meta") {
        if (getAttr(el, "http-equiv") !== null) continue;
        const key = getAttr(el, "property") ?? getAttr(el, "name") ?? "";
        if (/(:image|:url)$/.test(key)) {
          const url = toUrl(v);
          if (url === null) removeAttr(el, "content");
          else setAttr(el, "content", url);
          continue;
        }
      }
      const out = toText(v);
      if (target === "max" && !/^-?\d+$/.test(out)) {
        removeAttr(el, "max");
        continue;
      }
      setAttr(el, target, out);
    }
  };

  const walk = (el: Element, scope: Scope): void => {
    const cond = getAttr(el, "data-if");
    if (cond !== null && !truthy(cond, scope)) {
      detach(el);
      return;
    }
    const isRsvpForm = getAttr(el, "data-action") === "rsvp";
    if (isRsvpForm && (opts.rsvpAction === null || !truthy("guest", scope))) {
      detach(el);
      return;
    }
    applyAttributes(el, scope);
    if (opts.pageHref !== undefined && URL_ATTR_ELEMENTS.href!.has(el.tagName)) {
      const href = getAttr(el, "href");
      // Browsers ignore leading whitespace, so " #x" is still fragment-only.
      const fragment = href?.trimStart();
      if (fragment?.startsWith("#")) setAttr(el, "href", opts.pageHref + fragment);
    }
    if (isRsvpForm) setAttr(el, "action", opts.rsvpAction!);

    const repeat = getAttr(el, "data-repeat");
    if (repeat !== null) {
      const list = resolve(repeat, scope);
      const proto = el.childNodes.find(isElement);
      for (const child of el.childNodes) child.parentNode = null;
      el.childNodes = [];
      if (!proto || !Array.isArray(list)) return;
      for (const value of list) {
        const clone = cloneNode(proto, el);
        el.childNodes.push(clone);
        walk(clone, { item: value, inRepeat: true });
      }
      return;
    }

    const qrPath = getAttr(el, "data-qr");
    if (qrPath !== null) {
      setQr(el, resolve(qrPath, scope));
      return;
    }

    const field = getAttr(el, "data-field");
    if (field !== null) {
      if (!RAW_TEXT_ELEMENTS.has(el.tagName)) setText(el, toText(resolve(field, scope)));
      return;
    }
    for (const child of [...el.childNodes]) if (isElement(child)) walk(child, scope);
  };

  const htmlEl = document.childNodes.find(isElement);
  if (htmlEl) walk(htmlEl, { item: undefined, inRepeat: false });
  if (htmlEl) for (const [name, value] of htmlAttrs) setAttr(htmlEl, name, value);

  if (opts.baseHref !== null && htmlEl) {
    const head = htmlEl.childNodes.find((n): n is Element => isElement(n) && n.tagName === "head");
    if (head) {
      const attrs = [{ name: "href", value: opts.baseHref }];
      const base: Element = { nodeName: "base", tagName: "base", attrs, namespaceURI: htmlEl.namespaceURI, childNodes: [], parentNode: head };
      head.childNodes.unshift(base);
    }
  }

  return { html: serialize(document), unresolved: [...unresolved].sort() };
}

/** Renders `tpl` for a guest (or the public page when `data.guest` is null) with the app-injected render root. */
export function renderInvitation(tpl: Template, data: RenderData, opts: RenderOptions): RenderResult {
  return renderHtml(tpl.html, renderRoot(tpl, data), {
    fileUrl: opts.fileUrl,
    pageHref: opts.pageHref,
    rsvpAction: data.rsvpAction,
    baseHref: data.baseHref,
  });
}

/** The render root for `data`: stored content with the app-injected keys on top. */
export function renderRoot(tpl: Template, data: RenderData): Record<string, unknown> {
  const content = data.content as Record<string, unknown>;
  const gift = content.gift;
  // Injected keys are spread last so stored content can never override them; `gift.qr` is app-sourced too.
  return {
    ...content,
    ...(gift !== null && typeof gift === "object" && !Array.isArray(gift) ? { gift: { ...gift, qr: data.giftQr } } : {}),
    template: tpl.id,
    events: data.events,
    rsvp: data.rsvp,
    guest: data.guest,
    ui: data.ui,
  };
}
