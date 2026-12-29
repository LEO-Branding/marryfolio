// Pure VietQR (NAPAS EMVCo) payload builder. No DB imports: print templates import this subpath.
import type { GuestSide } from "./guests.js";
import banksFile from "./vietqr-banks.json" with { type: "json" };

export type GiftAccount = {
  label?: string;
  bankName?: string;
  accountNumber?: string;
  accountName?: string;
  bankBin?: string;
  side?: GuestSide;
};

type Bank = { bin: string; code: string; shortName: string; name: string };

/** CRC-16/CCITT-FALSE over the UTF-8 bytes, 4 uppercase hex chars. */
export function crc16Ccitt(s: string): string {
  let crc = 0xffff;
  for (const byte of new TextEncoder().encode(s)) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

export function tlv(id: string, value: string): string {
  if (value.length > 99) throw new Error(`TLV ${id} value too long (${value.length} > 99)`);
  return id + String(value.length).padStart(2, "0") + value;
}

// EMVCo caps the additional-data purpose field at 25 characters, and banks show it as plain ASCII.
const NOTE_MAX = 25;

// EMVCo gives the transaction amount (tag 54) at most 13 characters.
const AMOUNT_MAX = 9_999_999_999_999;

/** `amount` is in whole dong; without it the payer types their own. */
export function vietqrPayload(input: { bin: string; accountNumber: string; note: string; amount?: number }): string {
  if (!/^[0-9]{6}$/.test(input.bin)) throw new Error("bin must be 6 digits");
  const account = input.accountNumber.replace(/[\s-]/g, "");
  if (!/^[A-Z0-9]{1,19}$/.test(account)) throw new Error("accountNumber must be 1-19 chars of A-Z0-9");
  if (!/^[\x20-\x7E]+$/.test(input.note) || input.note.length > NOTE_MAX) {
    throw new Error(`note must be 1-${NOTE_MAX} printable ASCII chars`);
  }
  const { amount } = input;
  if (amount !== undefined && (!Number.isInteger(amount) || amount < 1 || amount > AMOUNT_MAX)) {
    throw new Error("amount must be a positive integer of at most 13 digits");
  }
  const beneficiary = tlv("00", input.bin) + tlv("01", account);
  const merchant = tlv("00", "A000000727") + tlv("01", beneficiary) + tlv("02", "QRIBFTTA");
  // Point of initiation: 11 is a static QR, 12 a dynamic one that carries its amount.
  const body =
    tlv("00", "01") +
    tlv("01", amount === undefined ? "11" : "12") +
    tlv("38", merchant) +
    tlv("53", "704") +
    (amount === undefined ? "" : tlv("54", String(amount))) +
    tlv("58", "VN") +
    tlv("62", tlv("08", input.note));
  return body + "6304" + crc16Ccitt(body + "6304");
}

function normalizeBank(s: string): string {
  return s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/đ/g, "d")
    .toLowerCase()
    .replace(/ngan hang|bank|tmcp/g, "")
    .replace(/[^a-z0-9]/g, "");
}

// Dropping "bank"/"ngan hang" makes some different banks share a key (SaigonBank and "TMCP Sài Gòn" both
// become "saigon"). A key owned by two BINs must not resolve: the wrong bank would receive the transfer.
const BIN_BY_KEY = new Map<string, string>();
const ambiguous = new Set<string>();
for (const b of banksFile.banks as Bank[]) {
  for (const key of [b.code, b.shortName, b.name].map(normalizeBank)) {
    if (!key) continue;
    const seen = BIN_BY_KEY.get(key);
    if (seen !== undefined && seen !== b.bin) ambiguous.add(key);
    else BIN_BY_KEY.set(key, b.bin);
  }
}
export const AMBIGUOUS_BANK_KEYS: ReadonlySet<string> = ambiguous;

/** An explicit valid bankBin wins; otherwise an exact match of the normalized bank name. No partial matches. */
export function resolveBankBin(account: { bankBin?: string; bankName?: string }): string | null {
  if (typeof account.bankBin === "string" && /^[0-9]{6}$/.test(account.bankBin)) return account.bankBin;
  if (typeof account.bankName !== "string") return null;
  const key = normalizeBank(account.bankName);
  if (!key || ambiguous.has(key)) return null;
  return BIN_BY_KEY.get(key) ?? null;
}

/**
 * Own side first, then side both/unset, then the first usable account. Accounts without a resolvable BIN or a
 * valid account number are skipped, so a bad first entry falls through to the next one.
 */
export function pickGiftAccount<A extends GiftAccount>(accounts: A[], side: GuestSide): (A & { bin: string }) | null {
  const usable = accounts.flatMap((a) => {
    const number = typeof a.accountNumber === "string" ? a.accountNumber.replace(/[\s-]/g, "") : "";
    const bin = /^[A-Z0-9]{1,19}$/.test(number) ? resolveBankBin(a) : null;
    return bin ? [{ ...a, bin }] : [];
  });
  return (
    usable.find((a) => a.side === side) ??
    usable.find((a) => a.side === undefined || a.side === "both") ??
    usable[0] ??
    null
  );
}

export function transferNote(code: string): string {
  return `MUNGCUOI ${code}`;
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function str(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}

const SIDES: readonly string[] = ["groom", "bride", "both"];

type GuestGiftInput = { content: unknown; guest: { inviteCode: string | null; side: GuestSide } };

/**
 * Never throws, because content is couple-entered. `index` is the account's position in `content.gift.accounts`;
 * `note` builds the transfer note from the guest's invitation code.
 */
function guestGift(input: GuestGiftInput, note: (code: string) => string = transferNote): { payload: string; index: number } | null {
  try {
    const gift = asRecord(asRecord(input.content)?.gift);
    if (!gift || gift.enabled !== true || gift.declined === true) return null;
    const code = input.guest.inviteCode;
    if (!code || !Array.isArray(gift.accounts)) return null;
    const accounts = gift.accounts.flatMap((raw: unknown, index: number) => {
      const a = asRecord(raw);
      if (!a) return [];
      const side = str(a.side);
      return [
        {
          index,
          bankName: str(a.bankName),
          accountNumber: str(a.accountNumber),
          bankBin: str(a.bankBin),
          side: side && SIDES.includes(side) ? (side as GuestSide) : undefined,
        },
      ];
    });
    const picked = pickGiftAccount(accounts, input.guest.side);
    if (!picked) return null;
    const payload = vietqrPayload({ bin: picked.bin, accountNumber: picked.accountNumber!, note: note(code) });
    return { payload, index: picked.index };
  } catch {
    return null;
  }
}

const NOTE_PREFIX = "MUNGCUOI";

function noteWord(name: unknown): string {
  if (typeof name !== "string") return "";
  return name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[đĐ]/g, "D")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

/**
 * Transfer note for the shared page, where no guest code exists: "MUNGCUOI " + groom + " " + bride, taken from
 * `couple.groom.name` and `couple.bride.name` in that order. Each name is uppercased ASCII without diacritics
 * (đ becomes D), keeps only A-Z and 0-9 and joins its words without spaces ("Mỹ Duyên" is MYDUYEN); a name with
 * nothing left (for example Japanese) is dropped. A note over 25 characters is cut hard and its end trimmed.
 */
export function coupleTransferNote(content: unknown): string {
  const couple = asRecord(asRecord(content)?.couple);
  const names = [couple?.groom, couple?.bride].map((p) => noteWord(asRecord(p)?.name)).filter((w) => w !== "");
  return [NOTE_PREFIX, ...names].join(" ").slice(0, NOTE_MAX).trimEnd();
}

// The template's own placeholder (`assets/sample/qr-mau.svg`), resolved like the renderer does against `/t/<id>/`:
// a dot-segment path that leaves the sample folder, a backslash or a control character is not a placeholder.
const SAMPLE_BASE = "https://sample.invalid/t/_/";
export function isSampleAssetPath(qr: unknown): boolean {
  if (typeof qr !== "string") return false;
  const s = qr.trim();
  if (!s.startsWith("assets/sample/") || s.includes("\\") || [...s].some((c) => c <= "\u001f" || c === "\u007f")) return false;
  try {
    return new URL(s, SAMPLE_BASE).pathname.startsWith("/t/_/assets/sample/");
  } catch {
    return false;
  }
}

// An uploaded image is an object (`{ fileId }`) or a URL string (including an app-injected QR); both win over a
// generated code. A template's sample placeholder is not an upload: couples who start from the sample keep it.
function hasUploadedQr(qr: unknown): boolean {
  if (typeof qr === "string") return qr.trim() !== "" && !isSampleAssetPath(qr);
  const o = asRecord(qr);
  return o !== null && Object.keys(o).length > 0;
}

/**
 * The shared page's generated VietQR for `content.gift.accounts[index]`, or null. Only an account without an
 * uploaded QR image, with a resolvable BIN and a valid account number qualifies. Never throws (couple-entered content).
 */
export function sharedGiftQrPayload(content: unknown, index: number): string | null {
  try {
    const gift = asRecord(asRecord(content)?.gift);
    if (!gift || gift.enabled !== true || gift.declined === true || !Array.isArray(gift.accounts)) return null;
    const a = asRecord(gift.accounts[index]);
    if (!a || hasUploadedQr(a.qr) || typeof a.accountNumber !== "string") return null;
    const bin = resolveBankBin({ bankBin: str(a.bankBin), bankName: str(a.bankName) });
    if (!bin) return null;
    return vietqrPayload({ bin, accountNumber: a.accountNumber, note: coupleTransferNote(content) });
  } catch {
    return null;
  }
}

/** Positions in `content.gift.accounts` for which `sharedGiftQrPayload` yields a code. */
export function sharedGiftQrIndexes(content: unknown): number[] {
  const accounts = asRecord(asRecord(content)?.gift)?.accounts;
  if (!Array.isArray(accounts)) return [];
  return accounts.flatMap((_: unknown, i: number) => (sharedGiftQrPayload(content, i) === null ? [] : [i]));
}

/** Null whenever no QR should show. */
export function giftQrPayload(input: GuestGiftInput): string | null {
  return guestGift(input)?.payload ?? null;
}

/**
 * The same account with the couple's shared note instead of the guest's code, even where that account has an
 * uploaded QR image: for a workspace without the per-guest QR, whose already open guest pages still ask for one.
 */
export function giftQrPayloadWithoutCode(input: GuestGiftInput): string | null {
  return guestGift(input, () => coupleTransferNote(input.content))?.payload ?? null;
}

/** Which of `content.gift.accounts` the guest's QR pays to; null exactly when `giftQrPayload` is null. */
export function giftQrAccountIndex(input: GuestGiftInput): number | null {
  return guestGift(input)?.index ?? null;
}
