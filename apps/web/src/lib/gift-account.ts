import type { GuestSide } from "@app/module-wedding";
import { pickGiftAccount, type GiftAccount } from "@app/module-wedding/vietqr";

const rec = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const str = (v: unknown) => (typeof v === "string" ? v : undefined);

/** The account a guest's QR pays to, for display next to it; content is couple-entered, so every field is checked. */
export function guestGiftAccount(content: unknown, side: GuestSide): { bank: string; number: string; name: string } | null {
  const raw = rec(rec(content)?.gift)?.accounts;
  if (!Array.isArray(raw)) return null;
  const accounts: GiftAccount[] = raw.flatMap((r: unknown) => {
    const a = rec(r);
    if (!a) return [];
    const s = str(a.side);
    return [
      {
        bankName: str(a.bankName),
        accountNumber: str(a.accountNumber),
        accountName: str(a.accountName),
        bankBin: str(a.bankBin),
        side: s === "groom" || s === "bride" || s === "both" ? s : undefined,
      },
    ];
  });
  const picked = pickGiftAccount(accounts, side);
  if (!picked) return null;
  return { bank: picked.bankName ?? "", number: picked.accountNumber ?? "", name: picked.accountName ?? "" };
}
