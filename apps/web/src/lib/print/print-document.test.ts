import { getTemplate, qrSvgPath, type Template } from "@app/invitation-templates";
import type { Wedding, WeddingEvent } from "@app/module-wedding";
import type { PrintGuest, PrintSource } from "@app/module-wedding/print";
import { describe, expect, it, vi } from "vitest";
import { MAX_CARDS_PER_DOCUMENT, buildPrintDocument, partRange, printSummary, type GiftQrFn, type PrintDocumentOptions } from "./print-document";

const PRINT_HTML = `<!doctype html><html lang="vi"><head><meta charset="utf-8"></head><body>
<section class="sheet"><b class="code" data-field="guest.code"></b><span class="label" data-field="ui.print.code"></span>
<i class="greeting" data-field="guest.greeting"></i><ul data-repeat="events"><li data-field="@.venueName"></li></ul>
<div class="invite-qr" data-qr="guest.qr"></div><div class="gift" data-if="gift.qr"><div data-qr="gift.qr"></div></div></section>
</body></html>`;

const template = (print: Template["print"]): Template => ({
  id: "vn-lich-son",
  tier: "free",
  family: "vn",
  locales: ["vi"],
  secondaryLocale: null,
  name: { vi: "Lịch son", ja: "Lịch son" },
  previewPath: "/t/vn-lich-son/assets/share.jpg",
  html: "<!doctype html><html><head></head><body></body></html>",
  schema: {},
  sample: {},
  print,
});
const withPrint = template({ html: PRINT_HTML, formats: ["a5", "a6"], sample: {}, shared: false });

const wedding = {
  id: "w1",
  tenantId: "t1",
  market: "vn",
  defaultLocale: "vi",
  publishedTemplateId: "vn-lich-son",
  publishedContent: { locale: "vi", gift: { enabled: true } },
  rsvpDeadline: null,
  rsvpAskAddress: false,
} as unknown as Wedding;

const event = (id: string, venueName: string) =>
  ({
    id,
    kind: "vn_tiec_cuoi",
    title: "",
    startsAt: new Date("2027-05-01T10:00:00Z"),
    doorsAt: null,
    venueName,
    address: "",
    mapUrl: null,
    notes: null,
    rsvpEnabled: true,
  }) as unknown as WeddingEvent;

let n = 0;
const guest = (over: Partial<PrintGuest> = {}): PrintGuest =>
  ({
    id: `g${++n}`,
    displayName: `Khách ${n}`,
    honorific: "anh",
    greetingOverride: null,
    partyCap: 1,
    side: "groom",
    token: `tok${n}`,
    inviteCode: `K${String(n).padStart(4, "2")}`.replace(/[01]/g, "2"),
    eventIds: [],
    ...over,
  }) as unknown as PrintGuest;

const source = (guests: PrintGuest[], events: WeddingEvent[] = []): PrintSource => ({
  kind: "ok",
  wedding,
  events,
  timeZone: "Asia/Ho_Chi_Minh",
  guests,
});

const giftStub: GiftQrFn = ({ guest: g }) => (g.inviteCode === null ? null : `PAY ${g.inviteCode}`);
const opts = (over: Partial<PrintDocumentOptions> = {}): PrintDocumentOptions => ({
  format: "a5",
  copy: "guest",
  bleed: false,
  part: 1,
  baseUrl: "https://app.test/",
  now: new Date("2027-01-01T00:00:00Z"),
  giftQr: giftStub,
  getTemplate: () => withPrint,
  ...over,
});

const count = (html: string, needle: string) => html.split(needle).length - 1;

describe("buildPrintDocument", () => {
  it("splits into parts of MAX_CARDS_PER_DOCUMENT; a part past the end is 404", () => {
    const guests = Array.from({ length: MAX_CARDS_PER_DOCUMENT + 1 }, () => guest());
    const p1 = buildPrintDocument(source(guests), opts());
    expect(p1.status === 200 && p1.cards).toBe(MAX_CARDS_PER_DOCUMENT);
    const p2 = buildPrintDocument(source(guests), opts({ part: 2 }));
    expect(p2.status === 200 && p2.cards).toBe(1);
    expect(buildPrintDocument(source(guests), opts({ part: 3 }))).toEqual({ status: 404 });
    expect(buildPrintDocument(source([]), opts())).toEqual({ status: 404 });
  });

  it("prints the code, the label in the content locale, the personal-link QR and the gift QR", () => {
    const g = guest({ inviteCode: "K7M4Q", token: "abc" });
    const out = buildPrintDocument(source([g]), opts());
    if (out.status !== 200) throw new Error("expected 200");
    expect(out.html).toMatch(/class="code"[^>]*>K7M4Q<\/b>/);
    expect(out.html).toMatch(/class="label"[^>]*>Mã thiệp<\/span>/);
    expect(out.html).toContain(`d="${qrSvgPath("https://app.test/g/abc")!.d}"`);
    expect(out.html).toContain(`d="${qrSvgPath("PAY K7M4Q")!.d}"`);
    expect(out.html).toContain('data-print-format="a5"');
  });

  it("a guest without a code gets an empty code and no gift QR", () => {
    const giftQr = vi.fn(giftStub);
    const out = buildPrintDocument(source([guest({ inviteCode: null })]), opts({ giftQr }));
    if (out.status !== 200) throw new Error("expected 200");
    expect(out.html).toMatch(/class="code"[^>]*><\/b>/);
    expect(count(out.html, "<svg")).toBe(1);
    expect(out.html).not.toContain('class="gift"');
    expect(giftQr).toHaveBeenCalledWith({ content: wedding.publishedContent, guest: { inviteCode: null, side: "groom" } });
  });

  it("shows only the events the guest is invited to, and still prints a guest with none", () => {
    const events = [event("e1", "Nhà hàng A"), event("e2", "Nhà gái")];
    const out = buildPrintDocument(source([guest({ eventIds: ["e2"] }), guest({ eventIds: [] })], events), opts());
    if (out.status !== 200) throw new Error("expected 200");
    expect(out.cards).toBe(2);
    expect(out.html).toMatch(/<li[^>]*>Nhà gái<\/li>/);
    expect(out.html).not.toContain("Nhà hàng A");
  });

  it("bleed adds data-print-bleed", () => {
    const out = buildPrintDocument(source([guest()]), opts({ bleed: true }));
    expect(out.status === 200 && out.html).toContain("data-print-bleed");
  });

  it("409 when not published, when the template has no print variant, or the format is not offered", () => {
    expect(buildPrintDocument({ kind: "not_published" }, opts())).toEqual({ status: 409, reason: "not_published" });
    expect(buildPrintDocument(source([guest()]), opts({ getTemplate: () => template(null) }))).toEqual({
      status: 409,
      reason: "no_print_template",
    });
    expect(buildPrintDocument(source([guest()]), opts({ format: "a5-fold" }))).toEqual({ status: 409, reason: "format_unsupported" });
  });
});

describe.skipIf(!getTemplate("vn-hong-dao"))("vn-hong-dao shared copy (real template)", () => {
  const real = getTemplate("vn-hong-dao");
  const events = [event("e1", "Nhà hàng A"), event("e2", "Nhà gái"), event("e3", "Nhà trai")];
  const realWedding = { ...wedding, publishedTemplateId: "vn-hong-dao" } as unknown as Wedding;
  const dotted = (html: string) => (html.match(/class="guest-line dotted"/g) ?? []).length;

  for (const format of ["lg2", "envelope"] as const) {
    it(`${format} with bleed: no QR, blank guest line(s), no code, format page CSS`, () => {
      expect(real).not.toBeNull();
      const src = { ...source([guest(), guest()], events), wedding: realWedding } as PrintSource;
      const out = buildPrintDocument(src, opts({ copy: "shared", format, bleed: true, getTemplate: () => real }));
      if (out.status !== 200) throw new Error("expected 200");
      expect(out.cards).toBe(1);
      expect(out.html).not.toContain("<svg class=\"qr");
      expect(out.html).not.toContain("crispEdges");
      expect(out.html).not.toMatch(/data-qr[^>]*>\s*<svg/);
      expect(out.html).not.toMatch(/K[2-9A-Z]{4}\d/);
      expect(out.html).toContain(`data-print-format="${format}"`);
      expect(out.html).toContain("data-print-bleed");
      // The page size for the format lives in print.css (@page <format>-bleed), selected by the root attributes.
      expect(out.html).toContain('<link rel="stylesheet" href="print.css">');
      // @94e1a83 dropped the dotted name lines from the invitation arch (it prints a shared greeting instead); only the envelope's remain.
      expect(dotted(out.html)).toBe(1);
    });
  }

  const sharedHtml = (labels: Record<string, unknown>) => {
    const src = { ...source([guest()], events), wedding: { ...realWedding, publishedContent: { locale: "vi", labels } } } as PrintSource;
    const out = buildPrintDocument(src, opts({ copy: "shared", format: "lg2", getTemplate: () => real }));
    if (out.status !== 200) throw new Error("expected 200");
    return out.html;
  };

  it("prints the large guest word when labels.sharedGuestWord is set", () => {
    const html = sharedHtml({ sharedGuestWord: "Quý Khách" });
    expect(html).toMatch(/class="guest-word"[^>]*>\s*Quý Khách/);
  });

  it("a draft without labels.sharedGuestWord keeps the old greeting line", () => {
    const html = sharedHtml({ greetingFallback: "Trân trọng kính mời quý khách" });
    expect(html).not.toContain('class="guest-word"');
    expect(html).toContain("Trân trọng kính mời quý khách");
  });
});

describe("buildPrintDocument shared copy", () => {
  const sharedTpl = template({ html: PRINT_HTML, formats: ["a5", "lg2"], sample: {}, shared: true });
  const three = [event("e1", "Nhà hàng A"), event("e2", "Nhà gái"), event("e3", "Nhà trai")];

  it("shared: one card, no greeting, empty code, no QR svg, all events", () => {
    const giftQr = vi.fn(giftStub);
    const guests = [guest({ eventIds: ["e1"] }), guest({ eventIds: ["e2"] })];
    const out = buildPrintDocument(source(guests, three), opts({ copy: "shared", format: "lg2", giftQr, getTemplate: () => sharedTpl }));
    if (out.status !== 200) throw new Error("expected 200");
    expect(out.cards).toBe(1);
    expect(count(out.html, "<svg")).toBe(0);
    expect(out.html).toMatch(/class="code"[^>]*><\/b>/);
    expect(out.html).toMatch(/class="greeting"[^>]*><\/i>/);
    for (const v of ["Nhà hàng A", "Nhà gái", "Nhà trai"]) expect(out.html).toContain(v);
    expect(giftQr).not.toHaveBeenCalled();
  });

  it("shared works with an empty guest list", () => {
    const out = buildPrintDocument(source([], three), opts({ copy: "shared", getTemplate: () => sharedTpl }));
    expect(out.status === 200 && out.cards).toBe(1);
  });

  it("shared on a template without print.shared is 409 shared_unsupported", () => {
    expect(buildPrintDocument(source([guest()], three), opts({ copy: "shared" }))).toEqual({ status: 409, reason: "shared_unsupported" });
  });

  it("an old shared link to a template without print.shared is shared_unsupported even for a format it does not declare", () => {
    expect(buildPrintDocument(source([guest()], three), opts({ copy: "shared", format: "a5-fold" }))).toEqual({
      status: 409,
      reason: "shared_unsupported",
    });
  });

  it("shared still 409 not_published before publishing", () => {
    expect(buildPrintDocument({ kind: "not_published" }, opts({ copy: "shared", getTemplate: () => sharedTpl }))).toEqual({
      status: 409,
      reason: "not_published",
    });
  });
});

describe("partRange", () => {
  it("numbers guests from 1 and stops at the last guest", () => {
    expect(partRange(1, 312)).toEqual({ from: 1, to: 200 });
    expect(partRange(2, 312)).toEqual({ from: 201, to: 312 });
    expect(partRange(1, 3)).toEqual({ from: 1, to: 3 });
  });
});

describe("printSummary", () => {
  it("counts guests, guests without a code and parts", () => {
    const guests = [guest(), guest({ inviteCode: null }), ...Array.from({ length: MAX_CARDS_PER_DOCUMENT }, () => guest())];
    expect(printSummary(guests)).toEqual({ guests: MAX_CARDS_PER_DOCUMENT + 2, withoutCode: 1, parts: 2 });
  });
});
