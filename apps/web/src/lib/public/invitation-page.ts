import type { Entitlements } from "@app/core";
import type { Db } from "@app/db";
import { absoluteOgUrls, getTemplate, renderInvitation } from "@app/invitation-templates";
import {
  buildRenderData,
  findGuestInvitation,
  findPublishedBySlug,
  type Guest,
  type PublicInvitation,
  type Wedding,
} from "@app/module-wedding";
import { LOCALES, isLocale, pickLocale, type Locale } from "@app/shared/locale";
import { publicGuest } from "@/lib/demo";
import { demoMode } from "@/lib/demo-mode";
import { guestGiftQr, withGuestGiftQrImage, withSharedGiftQrImages } from "@/lib/gift-qr";
import { messagesFor } from "@/lib/i18n";
import { guestQrAllowed } from "./guest-qr-allowed";

export type PublicPage = { status: 200; html: string; headers: Record<string, string> } | { status: 404 };

type RsvpStatus = "ok" | "closed" | "invalid";
const RSVP_STATUSES: readonly string[] = ["ok", "closed", "invalid"] satisfies RsvpStatus[];
const NOT_FOUND = { status: 404 } as const;

const fileUrl = (id: string) => "/api/public/files/" + id;

export const weddingLocale = (wedding: Pick<Wedding, "defaultLocale">): Locale => pickLocale([wedding.defaultLocale], "vi");

/** The `?lang=` override when it names a supported locale, else null (never echoed raw into a URL). */
export const langParam = (raw: string | null | undefined): Locale | null => (isLocale(raw) ? raw : null);

/** Where the guest's form posts; carries `?lang` so the redirect after a plain POST keeps the page language. */
export const rsvpActionFor = (token: string, lang: Locale | null): string =>
  `/g/${token}/rsvp${lang ? `?lang=${lang}` : ""}`;

/** `/g/<token>` with the validated `?lang`/`?rsvp` (same order as the no-JS RSVP redirect) the page was served for, so a `#` link is a same-page jump, not a reload. */
function guestPageHref(token: string, lang: Locale | null, status: RsvpStatus | null): string {
  const query = new URLSearchParams();
  if (lang) query.set("lang", lang);
  if (status) query.set("rsvp", status);
  const qs = query.toString();
  return `/g/${encodeURIComponent(token)}${qs ? `?${qs}` : ""}`;
}

function render(
  inv: PublicInvitation,
  view: {
    guest: Guest | null;
    /** Whether the guest gets their own gift QR; without it their page shows the shared page's. */
    guestQr: boolean;
    locale: Locale;
    submitted: boolean;
    status: RsvpStatus | null;
    rsvpAction: string | null;
    /** This page's own path (and the query that shapes it), so in-page `#` links stay on it despite the template `<base>`. */
    pageHref: string;
    now: Date;
    baseUrl: string;
  },
): PublicPage {
  const { wedding } = inv;
  const tpl = wedding.publishedTemplateId === null ? null : getTemplate(wedding.publishedTemplateId);
  if (!tpl || wedding.publishedContent === null) return NOT_FOUND;
  // The guest's own QR wins on /g/; otherwise one is generated for each account that has no uploaded image.
  const qrGuest = view.guestQr ? view.guest : null;
  const content =
    qrGuest === null
      ? withSharedGiftQrImages(wedding.publishedContent, (i) => new URL(`/i/${wedding.slug}/gift-qr/${i}`, view.baseUrl).href)
      : withGuestGiftQrImage(wedding.publishedContent, qrGuest, new URL(`/g/${qrGuest.token}/gift-qr`, view.baseUrl).href);
  const data = buildRenderData({
    wedding,
    templateId: tpl.id,
    events: inv.events,
    content,
    timeZone: inv.timeZone,
    locale: view.locale,
    guest: view.guest,
    rsvp: { submitted: view.submitted, status: view.status },
    rsvpAction: view.rsvpAction,
    ui: { rsvp: messagesFor(view.locale).public.rsvp },
    now: view.now,
    secondaryLocale: tpl.secondaryLocale,
    // Per-guest QR payload for templates that print it (needs the guest's invitation code); shared QR images are set on content above.
    giftQr: qrGuest === null ? "" : guestGiftQr(wedding.publishedContent, qrGuest),
  });
  const { html } = renderInvitation(tpl, data, { fileUrl, pageHref: view.pageHref });
  const headers: Record<string, string> = {
    "Content-Type": "text/html; charset=utf-8",
    // Guest URLs carry the token; outbound links (maps, music) must not receive it.
    "Referrer-Policy": "no-referrer",
  };
  if (wedding.noindex) headers["X-Robots-Tag"] = "noindex";
  return { status: 200, html: absoluteOgUrls(html, { baseUrl: view.baseUrl, templateId: tpl.id }), headers };
}

/** `/i/<slug>`: the published invitation with a generic greeting and no RSVP form; 404 unless live. */
export async function renderPublicBySlug(db: Db, slug: string, opts: { now: Date; baseUrl: string }): Promise<PublicPage> {
  const inv = await findPublishedBySlug(db, slug);
  if (!inv) return NOT_FOUND;
  return render(inv, {
    guest: null,
    guestQr: false,
    locale: weddingLocale(inv.wedding),
    submitted: false,
    status: null,
    rsvpAction: null,
    pageHref: `/i/${encodeURIComponent(slug)}`,
    ...opts,
  });
}

/**
 * `/g/<token>`: the guest's invitation with the RSVP form. Form chrome follows the guest's locale, then `?lang`,
 * then the wedding's; the invitation wording stays in its own language. 404 for an unknown or revoked token or a
 * wedding that is not live.
 */
export async function renderPublicByToken(
  db: Db,
  token: string,
  opts: { lang: string | null; status: string | null; now: Date; baseUrl: string; entitlements: Entitlements },
): Promise<PublicPage> {
  const inv = await findGuestInvitation(db, token);
  if (!inv) return NOT_FOUND;
  const lang = langParam(opts.lang);
  const status = opts.status !== null && RSVP_STATUSES.includes(opts.status) ? (opts.status as RsvpStatus) : null;
  const page = render(inv, {
    guest: publicGuest(inv.guest, messagesFor(weddingLocale(inv.wedding)).auth.demo.guestName),
    guestQr: await guestQrAllowed(db, opts.entitlements, inv.wedding.tenantId),
    locale: pickLocale([inv.guest.locale, lang], weddingLocale(inv.wedding)),
    submitted: inv.submitted,
    status,
    rsvpAction: rsvpActionFor(inv.guest.token, lang),
    pageHref: guestPageHref(inv.guest.token, lang, status),
    now: opts.now,
    baseUrl: opts.baseUrl,
  });
  if (page.status === 200) page.headers["Cache-Control"] = "no-store";
  return page;
}

// No guest or wedding is known on a 404, so the page speaks every supported language.
const NOT_FOUND_HTML =
  '<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
  '<meta name="robots" content="noindex"><title>404</title></head><body>' +
  LOCALES.map((l) => `<p lang="${l}">${messagesFor(l).public.errors.notFound}</p>`).join("") +
  "</body></html>";

export function pageResponse(page: PublicPage): Response {
  if (page.status === 404) {
    return new Response(NOT_FOUND_HTML, {
      status: 404,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Robots-Tag": "noindex",
        "Referrer-Policy": "no-referrer",
      },
    });
  }
  // These routes skip the proxy, which marks every other response of a demo.
  const headers = demoMode() ? { ...page.headers, "X-Robots-Tag": "noindex, nofollow" } : page.headers;
  return new Response(page.html, { status: 200, headers });
}
