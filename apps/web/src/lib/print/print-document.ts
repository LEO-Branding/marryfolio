import {
  getTemplate as registryTemplate,
  renderPrintDocument,
  type PrintCard,
  type PrintFormat,
  type Template,
} from "@app/invitation-templates";
import { buildRenderData, contentLocaleOf, type GuestSide } from "@app/module-wedding";
import type { PrintGuest, PrintSource } from "@app/module-wedding/print";
import { guestLink } from "@/lib/guest-link";
import { messagesFor } from "@/lib/i18n";

/** Cards per document: a browser print preview of a few hundred two-page cards is about what stays responsive. */
export const MAX_CARDS_PER_DOCUMENT = 200;

export type PrintOutcome =
  | { status: 200; html: string; cards: number }
  | { status: 409; reason: "not_published" | "no_print_template" | "format_unsupported" | "shared_unsupported" }
  | { status: 404 };

/** The shape of `giftQrPayload` (`@app/module-wedding/vietqr`): null when no gift QR applies. */
export type GiftQrFn = (input: { content: unknown; guest: { inviteCode: string | null; side: GuestSide } }) => string | null;

export type PrintDocumentOptions = {
  format: PrintFormat;
  /** `shared`: one identical card for offset printing, no guest data and no QR. */
  copy: "guest" | "shared";
  bleed: boolean;
  /** 1-based slice of MAX_CARDS_PER_DOCUMENT guests. */
  part: number;
  /** `env.BETTER_AUTH_URL`: the personal links in the QR codes are absolute. */
  baseUrl: string;
  now: Date;
  giftQr: GiftQrFn;
  getTemplate?: (id: string) => Template | null;
};

const fileUrl = (id: string) => "/api/public/files/" + id;

export function partCount(guests: number): number {
  return Math.ceil(guests / MAX_CARDS_PER_DOCUMENT);
}

/** 1-based positions of the first and last guest in `part` of a list of `guests`. */
export function partRange(part: number, guests: number): { from: number; to: number } {
  const from = (part - 1) * MAX_CARDS_PER_DOCUMENT + 1;
  return { from, to: Math.min(part * MAX_CARDS_PER_DOCUMENT, guests) };
}

/** The print template of a live wedding, or why there is none. */
export function printTemplateOf(
  source: PrintSource,
  getTemplate: (id: string) => Template | null = registryTemplate,
): { ok: true; template: Template } | { ok: false; reason: "not_published" | "no_print_template" } {
  if (source.kind !== "ok" || source.wedding.publishedContent === null || source.wedding.publishedTemplateId === null) {
    return { ok: false, reason: "not_published" };
  }
  const template = getTemplate(source.wedding.publishedTemplateId);
  if (template === null || template.print === null) return { ok: false, reason: "no_print_template" };
  return { ok: true, template };
}

/** One HTML document with the cards of one part, in the guest list's order. */
export function buildPrintDocument(source: PrintSource, opts: PrintDocumentOptions): PrintOutcome {
  const found = printTemplateOf(source, opts.getTemplate);
  if (!found.ok) return { status: 409, reason: found.reason };
  if (source.kind !== "ok") return { status: 409, reason: "not_published" };
  const tpl = found.template;
  // Checked before the format so an old shared link to a template without shared copy reports the real cause.
  if (opts.copy === "shared" && !tpl.print!.shared) return { status: 409, reason: "shared_unsupported" };
  if (!tpl.print!.formats.includes(opts.format)) return { status: 409, reason: "format_unsupported" };

  if (opts.copy === "shared") return buildSharedDocument(source, tpl, opts);

  const start = (opts.part - 1) * MAX_CARDS_PER_DOCUMENT;
  const guests = source.guests.slice(start, start + MAX_CARDS_PER_DOCUMENT);
  if (opts.part < 1 || guests.length === 0) return { status: 404 };

  const { wedding } = source;
  const content = wedding.publishedContent!;
  const locale = contentLocaleOf(content, wedding);
  const messages = messagesFor(locale);
  const eventsById = new Map(source.events.map((e) => [e.id, e]));
  const cards: PrintCard[] = guests.map((guest: PrintGuest) => {
    const invited = new Set(guest.eventIds);
    const data = buildRenderData({
      wedding,
      templateId: tpl.id,
      events: source.events.filter((e) => invited.has(e.id) && eventsById.has(e.id)),
      content,
      timeZone: source.timeZone,
      // A card reads entirely in the invitation's language; the RSVP chrome is unused (no form on paper).
      locale,
      guest,
      rsvp: { submitted: false, status: null },
      rsvpAction: null,
      ui: { rsvp: messages.public.rsvp },
      now: opts.now,
      secondaryLocale: tpl.secondaryLocale,
      giftQr: opts.giftQr({ content, guest: { inviteCode: guest.inviteCode, side: guest.side as GuestSide } }) ?? "",
    });
    return { data, guestCode: guest.inviteCode ?? "", guestQr: guestLink(opts.baseUrl, guest.token) };
  });
  const { html } = renderPrintDocument(tpl, cards, { fileUrl, format: opts.format, bleed: opts.bleed, uiPrint: messages.print.card });
  return { status: 200, html, cards: cards.length };
}

/** The guest list is irrelevant: every event, no greeting, no codes, and no QR (guest or gift) on the card. */
function buildSharedDocument(source: Extract<PrintSource, { kind: "ok" }>, tpl: Template, opts: PrintDocumentOptions): PrintOutcome {
  const { wedding } = source;
  const content = wedding.publishedContent!;
  const locale = contentLocaleOf(content, wedding);
  const messages = messagesFor(locale);
  const data = buildRenderData({
    wedding,
    templateId: tpl.id,
    events: source.events,
    content,
    timeZone: source.timeZone,
    locale,
    guest: null,
    rsvp: { submitted: false, status: null },
    rsvpAction: null,
    ui: { rsvp: messages.public.rsvp },
    now: opts.now,
    secondaryLocale: tpl.secondaryLocale,
    giftQr: "",
  });
  const { html } = renderPrintDocument(tpl, [{ data, guestCode: "", guestQr: "" }], {
    fileUrl,
    format: opts.format,
    bleed: opts.bleed,
    uiPrint: messages.print.card,
  });
  return { status: 200, html, cards: 1 };
}

export function printSummary(guests: PrintGuest[]): { guests: number; withoutCode: number; parts: number } {
  return {
    guests: guests.length,
    withoutCode: guests.filter((g) => g.inviteCode === null).length,
    parts: partCount(guests.length),
  };
}
