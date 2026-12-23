// Bank payer names arrive upper-cased, unaccented or half-width; guests are stored as typed. Compare both
// in one canonical form.
function normalizeName(s: string): string {
  return s
    .normalize("NFKC")
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .normalize("NFD")
    .replace(/\p{Mn}/gu, "")
    .replace(/[đĐ]/g, "d")
    .toUpperCase()
    .replace(/[\s\p{P}\p{S}]+/gu, "");
}

type PayerGuest = { id: string; displayName: string; furigana: string | null };

/**
 * The one guest whose name, furigana or furigana family name equals the payer, else null (no match or
 * several). A suggestion for the review queue only: it never confirms or links an entry.
 */
export function suggestGuestByPayer(payerName: string | null, guests: readonly PayerGuest[]): string | null {
  if (payerName === null) return null;
  const payer = normalizeName(payerName);
  if (payer === "") return null;
  const hits = new Set<string>();
  for (const g of guests) {
    const keys = [g.displayName];
    if (g.furigana !== null) {
      keys.push(g.furigana);
      const family = g.furigana.trim().split(/\s+/)[0];
      if (family) keys.push(family);
    }
    if (keys.some((k) => normalizeName(k) === payer)) hits.add(g.id);
  }
  return hits.size === 1 ? [...hits][0]! : null;
}
