import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse, type DefaultTreeAdapterTypes } from "parse5";
import { describe, expect, it } from "vitest";
import { loadTemplate } from "./codegen.js";
import { renderPrintDocument, type PrintCard, type PrintOptions } from "./print.js";
import { qrSvgPath } from "./qr.js";
import type { RenderData } from "./render.js";

type Element = DefaultTreeAdapterTypes.Element;
type Node = DefaultTreeAdapterTypes.Node;

const fixturesDir = fileURLToPath(new URL("./__fixtures__/", import.meta.url));
const tpl = loadTemplate(fixturesDir, "vn-print");

function all(node: Node, tag: string, out: Element[] = []): Element[] {
  if ("tagName" in node && node.tagName === tag) out.push(node);
  if ("childNodes" in node) for (const child of node.childNodes) all(child, tag, out);
  return out;
}
const attr = (el: Element | undefined, name: string) => el?.attrs.find((a) => a.name === name)?.value ?? null;
const classOf = (el: Element) => attr(el, "class") ?? "";
function text(node: Node): string {
  if (node.nodeName === "#text") return (node as DefaultTreeAdapterTypes.TextNode).value;
  return "childNodes" in node ? node.childNodes.map(text).join("") : "";
}

const ui = {
  rsvp: Object.fromEntries(
    ["title", "attending", "attendingYes", "attendingNo", "events", "adults", "children", "dietary", "message", "contact", "furigana", "postalCode", "address", "submit", "thanks", "closed", "invalid", "networkError", "deadline"].map((k) => [k, k]),
  ),
} as RenderData["ui"];

function card(code: string, giftQr = "000201010211" + code): PrintCard {
  return {
    data: {
      content: { couple: { groom: { name: "Minh Khoa" } }, gift: { enabled: true, qr: "stored" } },
      events: [],
      rsvp: { enabled: true, askAddress: false, deadline: null, deadlineLabel: null, closed: false, submitted: false, status: null, statusMessage: null },
      guest: { name: `Khách ${code}`, greeting: `Kính mời ${code}`, partyCap: 1 },
      ui,
      rsvpAction: "/g/tok/rsvp",
      baseHref: "/t/vn-print/",
      giftQr,
    },
    guestCode: code,
    guestQr: `https://app.test/g/token-${code}`,
  };
}

const opts = (over: Partial<PrintOptions> = {}): PrintOptions => ({
  fileUrl: (id) => `/api/public/files/${id}`,
  format: "a5",
  bleed: false,
  uiPrint: { code: "Mã thiệp", inviteQr: "Quét", giftQr: "Mừng cưới", giftQrNote: "Ghi chú" },
  ...over,
});

describe("renderPrintDocument", () => {
  it("renders one card with the format attribute, code, label and both QRs, and no RSVP form", () => {
    const { html, unresolved } = renderPrintDocument(tpl, [card("K7M4Q")], opts());
    const doc = parse(html);
    const htmlEl = all(doc, "html")[0];
    expect(attr(htmlEl, "data-print-format")).toBe("a5");
    expect(attr(htmlEl, "data-print-bleed")).toBeNull();
    expect(text(all(doc, "p").find((p) => classOf(p) === "code")!)).toBe("Mã thiệp K7M4Q");
    const svgs = all(doc, "svg");
    expect(svgs).toHaveLength(2);
    expect(attr(svgs[0]!.childNodes[0] as Element, "d")).toBe(qrSvgPath("https://app.test/g/token-K7M4Q")!.d);
    expect(attr(svgs[1]!.childNodes[0] as Element, "d")).toBe(qrSvgPath("000201010211K7M4Q")!.d);
    expect(html).not.toContain("<form");
    expect(html).not.toContain("stored");
    expect(unresolved).toEqual([]);
    expect(attr(all(doc, "base")[0], "href")).toBe("/t/vn-print/");
  });

  it("sets data-print-bleed when asked", () => {
    const { html } = renderPrintDocument(tpl, [card("K7M4Q")], opts({ bleed: true, format: "a6" }));
    const htmlEl = all(parse(html), "html")[0];
    expect(attr(htmlEl, "data-print-format")).toBe("a6");
    expect(attr(htmlEl, "data-print-bleed")).toBe("");
  });

  it("drops the gift block when the guest has no gift QR, and ignores a gift.qr stored in content", () => {
    const { html } = renderPrintDocument(tpl, [card("K7M4Q", "")], opts());
    const doc = parse(html);
    expect(all(doc, "div").some((d) => classOf(d) === "gift")).toBe(false);
    expect(all(doc, "svg")).toHaveLength(1);
  });

  it("concatenates a batch into one document: one head, every card's sheets in order", () => {
    const { html } = renderPrintDocument(tpl, ["AAAA2", "BBBB3", "CCCC4"].map((c) => card(c)), opts());
    const doc = parse(html);
    expect(all(doc, "head")).toHaveLength(1);
    expect(all(doc, "body")).toHaveLength(1);
    const sheets = all(doc, "section");
    expect(sheets.map(classOf)).toEqual(Array.from({ length: 3 }, () => ["sheet sheet-outside", "sheet sheet-inside"]).flat());
    const codes = all(doc, "b").map(text);
    expect(codes).toEqual(["AAAA2", "BBBB3", "CCCC4"]);
    expect(all(doc, "p").filter((p) => classOf(p) === "greeting").map(text)).toEqual(["Kính mời AAAA2", "Kính mời BBBB3", "Kính mời CCCC4"]);
  });

  it("throws for an unsupported format, a template without print, or no cards", () => {
    expect(() => renderPrintDocument(tpl, [card("K7M4Q")], opts({ format: "a5-fold" }))).toThrow(/a5-fold/);
    expect(() => renderPrintDocument({ ...tpl, print: null }, [card("K7M4Q")], opts())).toThrow(/no print variant/);
    expect(() => renderPrintDocument(tpl, [], opts())).toThrow(/at least one card/);
  });
});

describe("loadTemplate print entry", () => {
  function copyWithMeta(edit: (meta: Record<string, unknown>) => void): string {
    const dir = mkdtempSync(join(tmpdir(), "print-tpl-"));
    cpSync(join(fixturesDir, "vn-print"), join(dir, "vn-print"), { recursive: true });
    const metaFile = join(dir, "vn-print", "meta.json");
    const meta = JSON.parse(readFileSync(metaFile, "utf8")) as Record<string, unknown>;
    edit(meta);
    writeFileSync(metaFile, JSON.stringify(meta));
    return dir;
  }

  it("reads print.html, formats and print.sample.json", () => {
    expect(tpl.print?.formats).toEqual(["a5", "a6"]);
    expect(tpl.print?.html).toContain('data-qr="guest.qr"');
    expect((tpl.print?.sample as { guest: { code: string } }).guest.code).toBe("K7M4Q");
  });

  it("is null when meta.json has no print entry", () => {
    const dir = copyWithMeta((m) => delete m.print);
    expect(loadTemplate(dir, "vn-print").print).toBeNull();
  });

  it("refuses a missing entry file or an unknown format, naming the template", () => {
    const missing = copyWithMeta((m) => (m.print = { entry: "nope.html", formats: ["a5"] }));
    expect(() => loadTemplate(missing, "vn-print")).toThrow(/vn-print: .*meta\.print\.entry nope\.html missing/);
    const badFormat = copyWithMeta((m) => (m.print = { entry: "print.html", formats: ["a4"] }));
    expect(() => loadTemplate(badFormat, "vn-print")).toThrow(/vn-print: .*meta\.print\.formats/);
  });
});
