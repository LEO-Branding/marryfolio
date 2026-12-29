import type { Guest } from "@app/module-wedding";
import { giftQrAccountIndex, giftQrPayload, giftQrPayloadWithoutCode, sharedGiftQrIndexes } from "@app/module-wedding/vietqr";
import type { GiftQrFn } from "@/lib/print/print-document";

/** The one place the web app gets a guest's VietQR gift payload (print cards, `/g/<token>` and the guest page). */
export { giftQrPayload };

/** `gift.qr` for a guest's render: the payload, or `""` when none applies. */
export function guestGiftQr(content: unknown, guest: Pick<Guest, "inviteCode" | "side">, fn: GiftQrFn = giftQrPayload): string {
  return fn({ content, guest: { inviteCode: guest.inviteCode, side: guest.side as Parameters<GiftQrFn>[0]["guest"]["side"] } }) ?? "";
}

/** The same account's QR with the couple's shared note, or `""`: the guest's image without the per-guest QR feature. */
export function guestGiftQrWithoutCode(content: unknown, guest: Pick<Guest, "inviteCode" | "side">): string {
  return guestGiftQr(content, guest, giftQrPayloadWithoutCode);
}

/**
 * `content` with the image of the account the guest's QR pays to replaced by `url` (the guest's QR image), so the
 * web invitation shows a QR whose transfer note carries the guest's code. Other accounts keep their uploaded image.
 */
export function withGuestGiftQrImage<C>(content: C, guest: Pick<Guest, "inviteCode" | "side">, url: string): C {
  const index = giftQrAccountIndex({ content, guest: { inviteCode: guest.inviteCode, side: guest.side as Parameters<GiftQrFn>[0]["guest"]["side"] } });
  if (index === null) return content;
  // giftQrAccountIndex found an account there, so the path exists.
  const c = content as { gift: { accounts: Record<string, unknown>[] } };
  const accounts = c.gift.accounts.map((a, i) => (i === index ? { ...a, qr: url } : a));
  return { ...c, gift: { ...c.gift, accounts } } as C;
}

/**
 * `content` for the shared `/i/<slug>` page: every account without an uploaded QR image that can pay gets the
 * generated VietQR image `urlFor(index)`. Accounts with an uploaded image, or that cannot pay, are left as they are.
 */
export function withSharedGiftQrImages<C>(content: C, urlFor: (index: number) => string): C {
  const indexes = sharedGiftQrIndexes(content);
  if (indexes.length === 0) return content;
  // sharedGiftQrIndexes found accounts there, so the path exists.
  const c = content as { gift: { accounts: Record<string, unknown>[] } };
  const accounts = c.gift.accounts.map((a, i) => (indexes.includes(i) ? { ...a, qr: urlFor(i) } : a));
  return { ...c, gift: { ...c.gift, accounts } } as C;
}
