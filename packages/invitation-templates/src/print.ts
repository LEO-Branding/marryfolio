// Print cards (templates repo docs/CONTRACT.md "Print templates"). A batch is one HTML document: every card is
// rendered on its own, then the later cards' <body> children are appended to the first card's <body>. The print
// templates use no ids and no script, so concatenated bodies cannot collide.
import { parse, serialize, type DefaultTreeAdapterTypes } from "parse5";
import type { PrintFormat } from "./print-formats.js";
import type { Template } from "./registry.js";
import { renderHtml, renderRoot, type RenderData, type RenderOptions, type RenderResult, type UiPrintKey } from "./render.js";

type Element = DefaultTreeAdapterTypes.Element;
type ParentNode = DefaultTreeAdapterTypes.ParentNode;

export type PrintCard = { data: RenderData; guestCode: string; guestQr: string };

export type PrintOptions = RenderOptions & {
  format: PrintFormat;
  /** 3 mm bleed on every edge for a print shop (`data-print-bleed`); off = exact trim size for home printing. */
  bleed: boolean;
  /** Card chrome in the invitation's own locale (content.locale). */
  uiPrint: Record<UiPrintKey, string>;
};

const isElement = (node: object): node is Element => "tagName" in node;

function bodyOf(doc: ParentNode): Element | null {
  for (const child of doc.childNodes) {
    if (!isElement(child)) continue;
    if (child.tagName === "body") return child;
    const found = bodyOf(child);
    if (found) return found;
  }
  return null;
}

export function renderPrintDocument(tpl: Template, cards: PrintCard[], opts: PrintOptions): RenderResult {
  if (tpl.print === null) throw new Error(`template ${tpl.id} has no print variant`);
  if (!tpl.print.formats.includes(opts.format)) throw new Error(`template ${tpl.id} does not print ${opts.format}`);
  if (cards.length === 0) throw new Error("renderPrintDocument needs at least one card");

  const htmlAttrs: Record<string, string> = { "data-print-format": opts.format };
  if (opts.bleed) htmlAttrs["data-print-bleed"] = "";
  const unresolved = new Set<string>();
  let first: DefaultTreeAdapterTypes.Document | null = null;
  let firstBody: Element | null = null;

  for (const card of cards) {
    const base = renderRoot(tpl, card.data);
    const root = {
      ...base,
      guest: { ...(card.data.guest ?? {}), code: card.guestCode, qr: card.guestQr },
      ui: { ...card.data.ui, print: opts.uiPrint },
    };
    // rsvpAction null: a printed card never carries the RSVP form.
    const out = renderHtml(tpl.print.html, root, { fileUrl: opts.fileUrl, rsvpAction: null, baseHref: card.data.baseHref, htmlAttrs });
    for (const path of out.unresolved) unresolved.add(path);
    const doc = parse(out.html);
    if (first === null) {
      first = doc;
      firstBody = bodyOf(doc);
      if (firstBody === null) throw new Error(`template ${tpl.id}: print.html has no <body>`);
      continue;
    }
    const body = bodyOf(doc);
    if (body === null) continue;
    for (const child of body.childNodes) {
      child.parentNode = firstBody;
      firstBody!.childNodes.push(child);
    }
  }
  return { html: serialize(first!), unresolved: [...unresolved].sort() };
}
