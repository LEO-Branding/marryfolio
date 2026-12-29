import type { Entitlements } from "@app/core";
import type { Db } from "@app/db";
import { getTemplate, qrSvgPath } from "@app/invitation-templates";
import { findGuestInvitation, findPublishedBySlug } from "@app/module-wedding";
import { sharedGiftQrPayload } from "@app/module-wedding/vietqr";
import { guestGiftQr, guestGiftQrWithoutCode } from "@/lib/gift-qr";
import { guestQrAllowed } from "./guest-qr-allowed";

/**
 * The QR as a standalone SVG for an `<img>`. The white background and black modules are explicit: an image has no
 * page colour to inherit, and a template with a dark background must still give a scannable code.
 */
export function giftQrSvg(payload: string): string | null {
  const qr = qrSvgPath(payload);
  if (qr === null) return null;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${qr.size} ${qr.size}" shape-rendering="crispEdges">` +
    `<rect width="100%" height="100%" fill="#fff"/><path fill="#000" d="${qr.d}"/></svg>`
  );
}

const PRIVATE = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex",
};

const notFound = () =>
  new Response("Not found", { status: 404, headers: { ...PRIVATE, "Content-Type": "text/plain; charset=utf-8" } });

const svgResponse = (svg: string) =>
  new Response(svg, {
    status: 200,
    headers: {
      ...PRIVATE,
      "Content-Type": "image/svg+xml",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    },
  });

/**
 * `/g/<token>/gift-qr`: the guest's VietQR gift code, on the same terms as the guest page (404 for an unknown or
 * revoked token or a wedding that is not live) and only from published content. Without the per-guest QR feature the
 * same URL answers with the couple's shared note, because a page opened before may still load it.
 */
export async function guestGiftQrResponse(db: Db, token: string, entitlements: Entitlements): Promise<Response> {
  const inv = await findGuestInvitation(db, token);
  if (inv === null || inv.wedding.publishedTemplateId === null || inv.wedding.publishedContent === null) return notFound();
  const build = (await guestQrAllowed(db, entitlements, inv.wedding.tenantId)) ? guestGiftQr : guestGiftQrWithoutCode;
  const svg = giftQrSvg(build(inv.wedding.publishedContent, inv.guest));
  return svg === null ? notFound() : svgResponse(svg);
}

/**
 * `/i/<slug>/gift-qr/<index>`: the VietQR generated for `content.gift.accounts[index]` of the published invitation
 * (transfer note from the couple's names). 404 unless the wedding is live and that account qualifies, so an
 * uploaded QR image, an unknown bank or an out-of-range index never yields a code.
 */
export async function sharedGiftQrResponse(db: Db, slug: string, index: string): Promise<Response> {
  if (!/^(0|[1-9][0-9]{0,2})$/.test(index)) return notFound();
  const inv = await findPublishedBySlug(db, slug);
  // Live exactly as the page is: a known template and published content.
  const tplId = inv?.wedding.publishedTemplateId;
  const content = tplId != null && getTemplate(tplId) !== null ? inv?.wedding.publishedContent : null;
  const payload = content == null ? null : sharedGiftQrPayload(content, Number(index));
  const svg = payload === null ? null : giftQrSvg(payload);
  return svg === null ? notFound() : svgResponse(svg);
}
