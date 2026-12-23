import { parse, type DefaultTreeAdapterTypes } from "parse5";
import { describe, expect, it } from "vitest";
import { qrSvgMarkup, qrSvgPath } from "./qr.js";
import { getTemplate, type Template } from "./registry.js";
import { isAllowedUrl, renderHtml, renderInvitation, type RenderData, type RenderEvent } from "./render.js";

type Element = DefaultTreeAdapterTypes.Element;
type Node = DefaultTreeAdapterTypes.Node;

const fileUrl = (id: string) => `/api/public/files/${id}`;

function all(node: Node, tag?: string, out: Element[] = []): Element[] {
  if ("tagName" in node && (tag === undefined || node.tagName === tag)) out.push(node);
  if ("childNodes" in node) for (const child of node.childNodes) all(child, tag, out);
  return out;
}
function one(html: string, tag: string): Element | undefined {
  return all(parse(html), tag)[0];
}
function attr(el: Element | undefined, name: string): string | null {
  return el?.attrs.find((a) => a.name === name)?.value ?? null;
}
function text(node: Node): string {
  if (node.nodeName === "#text") return (node as DefaultTreeAdapterTypes.TextNode).value;
  return "childNodes" in node ? node.childNodes.map(text).join("") : "";
}
function bodyText(html: string): string {
  return text(one(html, "body")!);
}

/** The templates package's reference-test style: a body fragment rendered against an arbitrary root. */
function body(fragment: string, root: object, rsvpAction: string | null = null): string {
  return renderHtml(`<html><body>${fragment}</body></html>`, root, { fileUrl, rsvpAction, baseHref: null }).html;
}

const trackAData = {
  name: "Khoa",
  empty: "",
  flag: true,
  off: false,
  list: [
    { t: "a", tags: ["x", "y"] },
    { t: "b", tags: [] },
  ],
  url: "javascript:alert(1)",
  ok: "https://example.com/a",
  img: { fileId: "f 1" },
  cap: "4",
  bad: "4.5",
};

// Cases ported from the templates package's tools/render.test.ts.
describe("render rules (templates package reference cases)", () => {
  it("data-field sets text, never HTML", () => {
    expect(body(`<p data-field="v">x</p>`, { v: "<b>hi</b>" })).toContain("&lt;b&gt;hi&lt;/b&gt;");
  });

  it("data-if hides empty, false, missing and [] values; ! negates", () => {
    const html = body(
      `<i data-if="name">1</i><i data-if="empty">2</i><i data-if="off">3</i><i data-if="nope">4</i><i data-if="list.1.tags">5</i><i data-if="!flag">6</i><i data-if="!empty">7</i>`,
      trackAData,
    );
    expect(bodyText(html)).toBe("17");
  });

  it("data-repeat clones the first child per item with @-relative and nested paths", () => {
    const html = body(
      `<ul data-repeat="list"><li><b data-field="@.t"></b><i data-repeat="@.tags"><s data-field="@"></s></i><u data-if="!@.tags">none</u><em data-field="name"></em></li><li>stale</li></ul>`,
      trackAData,
    );
    expect(all(parse(html), "li")).toHaveLength(2);
    expect(bodyText(html)).toBe("axyKhoabnoneKhoa");
  });

  it("attributes: allowlist, URL allowlist, fileId, integer max", () => {
    const html = body(
      `<a data-field-href="url" href="#">x</a><a data-field-href="ok">y</a><img data-field-src="img"><input data-field-max="cap"><input data-field-max="bad" max="9"><div data-field-onclick="name"></div>`,
      trackAData,
    );
    const [a1, a2] = all(parse(html), "a");
    expect(attr(a1, "href")).toBeNull();
    expect(attr(a2, "href")).toBe("https://example.com/a");
    expect(attr(one(html, "img"), "src")).toBe("/api/public/files/f%201");
    const [i1, i2] = all(parse(html), "input");
    expect(attr(i1, "max")).toBe("4");
    expect(attr(i2, "max")).toBeNull();
    expect(attr(one(html, "div"), "onclick")).toBeNull();
  });

  // From the templates package.
  it("URLs with control characters or backslashes are rejected (browsers strip tab/newline, so java\\tscript: runs)", () => {
    const bad = ["java\tscript:alert(1)", "java\nscript:alert(1)", "java\rscript:x", "\x00javascript:x", "a\x7fb", "\\\\evil.example/x", "/\\evil.example/x"];
    const tpl = `<a data-field-href="u" href="#">x</a><img data-field-src="u" src="a.svg">`;
    for (const u of bad) {
      const html = body(tpl, { u });
      expect(attr(one(html, "a"), "href"), JSON.stringify(u)).toBeNull();
      expect(attr(one(html, "img"), "src"), JSON.stringify(u)).toBeNull();
    }
    expect(attr(one(body(tpl, { u: "assets/sample/a b.svg" }), "a"), "href")).toBe("assets/sample/a b.svg");
  });

  it("og:image content goes through the URL allowlist (rejected value drops the attribute)", () => {
    const html = renderHtml(`<html><head><meta property="og:image" data-field-content="u" content=""></head></html>`, { u: "javascript:x" }, {
      fileUrl,
      rsvpAction: null,
      baseHref: null,
    }).html;
    expect(attr(one(html, "meta"), "content")).toBeNull();
  });

  it("data-action=rsvp gets the action with a guest and is removed without one", () => {
    const tpl = `<html><body><form data-action="rsvp" action=""></form></body></html>`;
    const withGuest = renderHtml(tpl, { guest: { name: "A" } }, { fileUrl, rsvpAction: "/g/t/rsvp", baseHref: null }).html;
    expect(attr(one(withGuest, "form"), "action")).toBe("/g/t/rsvp");
    expect(renderHtml(tpl, {}, { fileUrl, rsvpAction: "/g/t/rsvp", baseHref: null }).html).not.toContain("<form");
  });

  it("unknown paths render empty and are reported", () => {
    const r = renderHtml(`<html><body><p data-field="couple.nope">x</p></body></html>`, { couple: {} }, { fileUrl, rsvpAction: null, baseHref: null });
    expect(r.html).toContain(`<p data-field="couple.nope"></p>`);
    expect(r.unresolved).toEqual(["couple.nope"]);
  });

  it("baseHref is injected first in head", () => {
    const r = renderHtml(`<html><head><title>t</title></head></html>`, {}, { fileUrl, rsvpAction: null, baseHref: "/t/x/" });
    expect(r.html).toContain(`<head><base href="/t/x/">`);
  });
});

const event = (over: Partial<RenderEvent>): RenderEvent => ({
  id: "e1",
  kind: "vn_tiec_cuoi",
  kindLabel: "Tiệc Cưới",
  title: "Tiệc Cưới",
  startsAt: "2026-12-20T18:30:00+07:00",
  doorsAt: null,
  venueName: "Nhà hàng",
  address: "Hà Nội",
  mapUrl: "https://maps.example/x",
  notes: "",
  rsvpEnabled: true,
  display: { day: "20", month: "Tháng 12", year: "2026", dd: "20", mm: "12", weekday: "Chủ Nhật", date: "20/12/2026", time: "18:30", doorsTime: "", startLabel: "Vào lúc" },
  lunar: null,
  rokuyo: null,
  ...over,
});

const ui = {
  rsvp: {
    title: "Xác nhận",
    attending: "a",
    attendingYes: "y",
    attendingNo: "n",
    events: "e",
    adults: "ad",
    children: "ch",
    dietary: "d",
    message: "m",
    contact: "c",
    furigana: "f",
    postalCode: "p",
    address: "addr",
    submit: "s",
    thanks: "t",
    closed: "cl",
    invalid: "i",
    networkError: "ne",
    deadline: "dl",
  },
};

function template(bodyHtml: string, head = ""): Template {
  return {
    id: "vn-test",
    tier: "free",
    family: "vn",
    locales: ["vi"],
    secondaryLocale: null,
    name: { vi: "Thử", ja: "テスト" },
    previewPath: "/t/vn-test/assets/share.jpg",
    html: `<!doctype html><html><head>${head}</head><body>${bodyHtml}</body></html>`,
    schema: {},
    sample: {},
    print: null,
  };
}

function data(over: Partial<RenderData> = {}): RenderData {
  return {
    content: { couple: { groom: { name: "Minh Khoa" } }, gift: { enabled: true } },
    events: [event({})],
    rsvp: { enabled: true, askAddress: false, deadline: null, deadlineLabel: null, closed: false, submitted: false, status: null, statusMessage: null },
    guest: { name: "Nam", greeting: "Kính mời anh Nam", partyCap: 3 },
    ui,
    rsvpAction: "/g/tok/rsvp",
    baseHref: "/t/vn-test/",
    giftQr: "",
    ...over,
  };
}

// The plan's own cases (Task 4 step 1).
describe("renderInvitation", () => {
  it("gift.qr always comes from data.giftQr, never from stored content", () => {
    const tpl = template(`<div class="g" data-qr="gift.qr"></div>`);
    const stored = { content: { gift: { enabled: true, qr: "stored-payload" } } };
    const none = renderInvitation(tpl, data({ ...stored, giftQr: "" }), { fileUrl }).html;
    expect(one(none, "svg")).toBeUndefined();
    const some = renderInvitation(tpl, data({ ...stored, giftQr: "000201" }), { fileUrl }).html;
    expect(attr(one(some, "path"), "d")).toBe(qrSvgPath("000201")!.d);
  });

  it("does not invent a gift object when content has none", () => {
    const tpl = template(`<p data-if="gift" class="x">gift</p>`);
    expect(renderInvitation(tpl, data({ content: {}, giftQr: "000201" }), { fileUrl }).html).not.toContain('class="x"');
  });
  it("escapes a text field and adds no <script> element", () => {
    const tpl = template(`<p data-field="couple.groom.name"></p>`);
    const html = renderInvitation(tpl, data({ content: { couple: { groom: { name: "<script>alert(1)</script>" } } } }), { fileUrl }).html;
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(all(parse(html), "script")).toHaveLength(0);
  });

  it("drops a javascript: mapUrl inside data-repeat=events", () => {
    const tpl = template(`<ul data-repeat="events"><li><a data-field-href="@.mapUrl" href="#">map</a></li></ul>`);
    const html = renderInvitation(tpl, data({ events: [event({ mapUrl: "javascript:alert(1)" })] }), { fileUrl }).html;
    expect(attr(one(html, "a"), "href")).toBeNull();
  });

  it("repeats events in order with @.venueName per item", () => {
    const tpl = template(`<ul data-repeat="events"><li data-repeat-item><span data-field="@.venueName"></span></li></ul>`);
    const events = [event({ id: "a", venueName: "A" }), event({ id: "b", venueName: "B" }), event({ id: "c", venueName: "C" })];
    const html = renderInvitation(tpl, data({ events }), { fileUrl }).html;
    expect(all(parse(html), "li").map(text)).toEqual(["A", "B", "C"]);
  });

  it("data-if=!@.doorsAt shows only on items without doorsAt", () => {
    const tpl = template(`<ul data-repeat="events"><li><b data-field="@.id"></b><i data-if="!@.doorsAt">no-doors</i></li></ul>`);
    const events = [event({ id: "a", doorsAt: "2026-12-20T17:30:00+07:00" }), event({ id: "b", doorsAt: null })];
    const html = renderInvitation(tpl, data({ events }), { fileUrl }).html;
    expect(all(parse(html), "li").map(text)).toEqual(["a", "bno-doors"]);
  });

  it("data-if=gift.enabled with false removes the element", () => {
    const tpl = template(`<section data-if="gift.enabled">gift</section>`);
    const html = renderInvitation(tpl, data({ content: { gift: { enabled: false } } }), { fileUrl }).html;
    expect(html).not.toContain("<section");
  });

  it("drops max when guest.partyCap is not an integer", () => {
    const tpl = template(`<form data-action="rsvp"><input name="adults" max="10" data-field-max="guest.partyCap"></form>`);
    const guest = { name: "Nam", greeting: "g", partyCap: "3; x" as unknown as number };
    const html = renderInvitation(tpl, data({ guest }), { fileUrl }).html;
    expect(attr(one(html, "input"), "max")).toBeNull();
    const ok = renderInvitation(tpl, data(), { fileUrl }).html;
    expect(attr(one(ok, "input"), "max")).toBe("3");
  });

  it("drops a javascript: og:image content", () => {
    const tpl = template("", `<meta property="og:image" data-field-content="share.image" content="">`);
    const html = renderInvitation(tpl, data({ content: { share: { image: "javascript:alert(1)" } } }), { fileUrl }).html;
    expect(attr(one(html, "meta"), "content")).toBeNull();
  });

  it("renders { fileId } as whatever fileUrl returns, in src and og:image", () => {
    const tpl = template(`<img data-field-src="share.image">`, `<meta property="og:image" data-field-content="share.image">`);
    const html = renderInvitation(tpl, data({ content: { share: { image: { fileId: "f1" } } } }), {
      fileUrl: (id) => `/api/files/${id}?inline=1`,
    }).html;
    expect(attr(one(html, "img"), "src")).toBe("/api/files/f1?inline=1");
    expect(attr(one(html, "meta"), "content")).toBe("/api/files/f1?inline=1");
  });

  it("rsvpAction null removes the form; a string sets its action", () => {
    const tpl = template(`<form data-action="rsvp" method="post" action=""><button>ok</button></form>`);
    expect(renderInvitation(tpl, data({ rsvpAction: null }), { fileUrl }).html).not.toContain("<form");
    expect(attr(one(renderInvitation(tpl, data(), { fileUrl }).html, "form"), "action")).toBe("/g/tok/rsvp");
    expect(renderInvitation(tpl, data({ guest: null }), { fileUrl }).html).not.toContain("<form");
  });

  it("injects <base href> first in head", () => {
    const html = renderInvitation(template("", "<title>t</title>"), data(), { fileUrl }).html;
    expect(html).toContain(`<head><base href="/t/vn-test/"><title>`);
  });

  it("an unknown path renders empty without throwing and is reported", () => {
    const tpl = template(`<p data-field="couple.nope">sample</p>`);
    const r = renderInvitation(tpl, data(), { fileUrl });
    expect(text(one(r.html, "p")!)).toBe("");
    expect(r.unresolved).toEqual(["couple.nope"]);
  });

  it("injected keys win over same-named keys in content", () => {
    const tpl = template(`<p data-field="guest.greeting"></p><i data-field="template"></i><b data-field="ui.rsvp.title"></b>`);
    const content = { guest: { greeting: "spoofed" }, template: "other", ui: { rsvp: { title: "spoofed" } } };
    const html = renderInvitation(tpl, data({ content }), { fileUrl }).html;
    expect(bodyText(html)).toBe("Kính mời anh Namvn-testXác nhận");
  });
});

describe("pageHref: fragment-only links stay on the page", () => {
  const render = (fragment: string, root: object, pageHref?: string) =>
    renderHtml(`<html><body>${fragment}</body></html>`, root, { fileUrl, rsvpAction: null, baseHref: "/t/x/", pageHref }).html;

  it("rewrites <a> and <area> fragment hrefs, including a bare #", () => {
    const html = render('<a href="#thiep">a</a><area href="#m"><a href="#">b</a><a href="  #x">c</a>', {}, "/i/anna");
    expect(html).toContain('href="/i/anna#thiep"');
    expect(html).toContain('href="/i/anna#m"');
    expect(html).toContain('href="/i/anna#"');
    expect(html).toContain('href="/i/anna#x"');
  });

  it("rewrites a content-supplied fragment URL (data-field-href)", () => {
    expect(render('<a data-field-href="u" href="#">x</a>', { u: "#rsvp" }, "/g/tok?lang=ja")).toContain('href="/g/tok?lang=ja#rsvp"');
  });

  it("leaves everything as written without pageHref", () => {
    const html = render('<a href="#thiep">a</a>', {});
    expect(html).toContain('href="#thiep"');
  });

  it("leaves non-fragment hrefs and other elements untouched", () => {
    const html = render(
      '<a href="https://e.com/#x">a</a><a href="rel/#x">b</a><a href="/p#x">c</a><svg><use href="#blossom"></use></svg><link href="#z">',
      {},
      "/i/anna",
    );
    expect(html).toContain('href="https://e.com/#x"');
    expect(html).toContain('href="rel/#x"');
    expect(html).toContain('href="/p#x"');
    expect(html).toContain('<use href="#blossom">');
    expect(html).toContain('href="#z"');
    expect(html).not.toContain("/i/anna");
  });

  it("escapes a quote in the fragment inside the attribute", () => {
    expect(render('<a data-field-href="u" href="#">x</a>', { u: '#a"b' }, "/i/anna")).toContain('href="/i/anna#a&quot;b"');
  });

  it("rejects a pageHref that is not a single-slash app path", () => {
    for (const bad of ["", "i/anna", "//evil.com", "/\\evil.com", "https://evil.com/", "javascript:alert(1)", "/a b", "/a\tb", "/a#b", "/a\nb"]) {
      expect(() => render("<p></p>", {}, bad), JSON.stringify(bad)).toThrow(/pageHref/);
    }
    expect(() => render("<p></p>", {}, "/g/tok?lang=ja&status=ok")).not.toThrow();
  });

  it.skipIf(!getTemplate("vn-hong-dao"))("renderInvitation passes it through: vn-hong-dao cover link on /i/ and /g/ pages", () => {
    const tpl = getTemplate("vn-hong-dao")!;
    for (const pageHref of ["/i/anna", "/g/tok"]) {
      const html = renderInvitation(tpl, data({ content: tpl.sample as object, baseHref: "/t/vn-hong-dao/" }), { fileUrl, pageHref }).html;
      expect(html).toContain(`href="${pageHref}#thiep"`);
    }
    expect(renderInvitation(tpl, data({ content: tpl.sample as object, baseHref: "/t/vn-hong-dao/" }), { fileUrl }).html).toContain('href="#thiep"');
  });
});

describe("security hardening beyond the reference renderer", () => {
  it.each([
    "https://example.com/a",
    "http://example.com/a",
    "HTTPS://example.com",
    "tel:+84901234567",
    "mailto:a@example.com",
    "/api/public/files/abc",
    "assets/sample/sen.svg",
    "style.css",
    "#rsvp",
    "?q=1",
    "assets/sample/a b.svg",
    "./assets/x.svg",
    "assets/../style.css",
  ])("allows %s", (url) => {
    expect(isAllowedUrl(url)).toBe(true);
  });

  it.each([
    "",
    "   ",
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    " javascript:alert(1)",
    "\u00a0javascript:alert(1)",
    "java\tscript:alert(1)",
    "java\nscript:alert(1)",
    "\u0001javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox",
    "//evil.example/x",
    "/\\evil.example",
    "\\\\evil.example",
    "/admin",
    "/api/files/abc",
    "/api/public/filesX/abc",
    "/api/public/files/../../admin",
    "/api/public/files/%2e%2e/%2e%2e/admin",
    "../../admin",
    "assets/../../../api/files/x?inline=1",
    "./../../g/tok/rsvp",
    "..",
    "%2e%2e/%2e%2e/admin",
    "assets/%2e%2e/%2e%2e/%2e%2e/api/files/x",
    ".%2e/.%2E/g/tok/rsvp",
    "../other-template/assets/x.svg",
  ])("rejects %j", (url) => {
    expect(isAllowedUrl(url)).toBe(false);
  });

  it("never fills text into script/style elements", () => {
    const html = body(`<script data-field="v">var a = 1;</script><style data-field="v">p{}</style>`, { v: "</script><img src=x onerror=alert(1)>" });
    expect(html).not.toContain("onerror");
    expect(html).toContain("var a = 1;");
  });

  it("sets URL attributes only on link and media elements", () => {
    const html = body(`<iframe data-field-src="ok"></iframe><script data-field-src="ok"></script><link data-field-href="ok"><img data-field-src="ok"><a data-field-href="ok">a</a>`, trackAData);
    expect(attr(one(html, "iframe"), "src")).toBeNull();
    expect(attr(one(html, "script"), "src")).toBeNull();
    expect(attr(one(html, "link"), "href")).toBeNull();
    expect(attr(one(html, "img"), "src")).toBe("https://example.com/a");
    expect(attr(one(html, "a"), "href")).toBe("https://example.com/a");
  });

  it("a quote or tag in an attribute value cannot break out of the attribute", () => {
    const evil = `x" onerror="alert(1)"><script>alert(2)</script><b a="`;
    const html = body(`<img data-field-alt="v" alt=""><input data-field-value="v" value="">`, { v: evil });
    const img = one(html, "img");
    const input = one(html, "input");
    expect(attr(img, "alt")).toBe(evil);
    expect(attr(input, "value")).toBe(evil);
    expect(img?.attrs.map((a) => a.name).sort()).toEqual(["alt", "data-field-alt"]);
    expect(input?.attrs.map((a) => a.name).sort()).toEqual(["data-field-value", "value"]);
    expect(all(parse(html), "script")).toHaveLength(0);
    expect(all(parse(html), "b")).toHaveLength(0);
  });

  it("never sets content on a meta http-equiv", () => {
    const html = renderHtml(`<html><head><meta http-equiv="refresh" data-field-content="v"></head></html>`, { v: "0;url=https://evil.example" }, {
      fileUrl,
      rsvpAction: null,
      baseHref: null,
    }).html;
    expect(attr(one(html, "meta"), "content")).toBeNull();
  });

  it("does not resolve inherited properties", () => {
    const r = body(`<p data-field="constructor.name"></p><p data-if="toString">x</p>`, {});
    expect(bodyText(r)).toBe("");
  });

  it("passes the fileId to fileUrl URI-encoded", () => {
    const html = body(`<img data-field-src="img">`, { img: { fileId: "../x?y" } });
    expect(attr(one(html, "img"), "src")).toBe("/api/public/files/..%2Fx%3Fy");
  });

  it("reports @-relative paths used outside a repeat", () => {
    const r = renderHtml(`<html><body><p data-field="@.x"></p><p data-field="@"></p></body></html>`, {}, { fileUrl, rsvpAction: null, baseHref: null });
    expect(r.unresolved).toEqual(["@", "@.x"]);
  });
});

describe("data-qr", () => {
  it("replaces the children with the app-built QR svg for a string value", () => {
    const html = body(`<div class="qr" data-qr="guest.qr"><span>old</span></div>`, { guest: { qr: "https://x.test/g/t" } });
    const div = all(parse(html), "div")[0]!;
    expect(all(div, "span")).toHaveLength(0);
    expect(div.childNodes).toHaveLength(1);
    const svg = div.childNodes[0] as Element;
    expect(svg.tagName).toBe("svg");
    expect(html).toContain(qrSvgMarkup("https://x.test/g/t")!.replace("/></svg>", "></path></svg>"));
    expect(attr(svg, "viewBox")).toBe(`0 0 ${qrSvgPath("https://x.test/g/t")!.size} ${qrSvgPath("https://x.test/g/t")!.size}`);
  });

  it("empties the element for an empty, non-string or missing value and reports only the missing path", () => {
    for (const root of [{ v: "" }, { v: 12 }, { v: { a: 1 } }, {}]) {
      const r = renderHtml(`<html><body><div data-qr="v"><i>x</i></div></body></html>`, root, { fileUrl, rsvpAction: null, baseHref: null });
      expect(all(parse(r.html), "div")[0]!.childNodes).toHaveLength(0);
      expect(r.unresolved).toEqual(Object.hasOwn(root, "v") ? [] : ["v"]);
    }
  });

  it("never puts the value into the markup", () => {
    const html = body(`<div data-qr="v"></div>`, { v: '"><script>alert(1)</script>' });
    expect(html).not.toContain("<script");
    expect(html).not.toContain("alert");
  });

  it("resolves @-relative paths per repeat item", () => {
    const html = body(`<ul data-repeat="list"><li data-qr="@.code"></li></ul>`, { list: [{ code: "A" }, { code: "B" }] });
    const svgs = all(parse(html), "svg");
    expect(svgs).toHaveLength(2);
    expect(attr(svgs[0]!.childNodes[0] as Element, "d")).toBe(qrSvgPath("A")!.d);
    expect(attr(svgs[1]!.childNodes[0] as Element, "d")).toBe(qrSvgPath("B")!.d);
  });
});

describe("htmlAttrs", () => {
  const render = (htmlAttrs: Record<string, string>) =>
    renderHtml(`<html><body></body></html>`, {}, { fileUrl, rsvpAction: null, baseHref: null, htmlAttrs }).html;

  it("sets data-print-* attributes on <html>", () => {
    const html = render({ "data-print-format": "a6", "data-print-bleed": "" });
    expect(attr(one(html, "html"), "data-print-format")).toBe("a6");
    expect(attr(one(html, "html"), "data-print-bleed")).toBe("");
  });

  it("throws for any other attribute name", () => {
    expect(() => render({ onload: "x" })).toThrow(/data-print/);
    expect(() => render({ "data-print-A": "x" })).toThrow(/data-print/);
  });
});
