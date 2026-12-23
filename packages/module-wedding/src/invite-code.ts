import { randomBytes } from "node:crypto";

/**
 * Guests type this code into bank transfer notes, so the alphabet drops the look-alikes
 * 0/O, 1/I/L and U. 30 symbols.
 */
export const INVITE_CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ";
export const INVITE_CODE_LENGTH = 5;

/** Bytes at or above this value are discarded so `byte % 30` is uniform (240 = 30 * 8). */
const REJECT_FROM = 240;
const BATCH_SIZE = 16;
const MAX_COLLISIONS = 50;

/**
 * Returns a code not in `taken`. Callers serialize code assignment per tenant with an advisory
 * lock (`lockInviteCodes`) before reading `taken`; the `guests_tenant_invite_code` unique index
 * is the final guarantee.
 */
export function newInviteCode(
  taken: ReadonlySet<string>,
  random: (n: number) => Uint8Array = randomBytes,
): string {
  for (let attempt = 0; attempt < MAX_COLLISIONS; attempt++) {
    const code = drawCode(random);
    if (!taken.has(code)) return code;
  }
  throw new Error("invite code space exhausted");
}

/**
 * Canonical form of a code typed by a guest or pasted from a transfer note. Returns null when
 * the result cannot be a code, so callers can reject it without a DB lookup.
 */
export function normalizeInviteCode(raw: string): string | null {
  const code = raw.trim().toUpperCase().replace(/[\s-]/g, "");
  if (code.length !== INVITE_CODE_LENGTH) return null;
  for (const ch of code) {
    if (!INVITE_CODE_ALPHABET.includes(ch)) return null;
  }
  return code;
}

function drawCode(random: (n: number) => Uint8Array): string {
  let out = "";
  let pending: Uint8Array = new Uint8Array(0);
  let index = 0;
  while (out.length < INVITE_CODE_LENGTH) {
    const byte = pending[index];
    if (byte === undefined) {
      pending = random(BATCH_SIZE);
      index = 0;
      continue;
    }
    index++;
    if (byte >= REJECT_FROM) continue;
    out += INVITE_CODE_ALPHABET.charAt(byte % INVITE_CODE_ALPHABET.length);
  }
  return out;
}
