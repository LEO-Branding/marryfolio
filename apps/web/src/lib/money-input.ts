const MAX_AMOUNT = 1e12;
const SYMBOLS = /VNĐ|VND|JPY|đồng|[₫đ¥円]/gi;
// Whole units only: a separator must start a group of exactly 3 digits, otherwise it reads as a decimal point.
const WHOLE = /^(\d+|\d{1,3}([.,]\d{3})+)$/;

/** Parses typed money ("1.500.000", "¥300,000", "1 500 000 ₫") to whole units; null when blank or not a whole amount. */
export function parseMoneyInput(raw: string): number | null {
  const s = raw.replace(SYMBOLS, "").replace(/[\s ]/g, "");
  if (!WHOLE.test(s)) return null;
  const n = Number(s.replace(/[.,]/g, ""));
  return Number.isSafeInteger(n) && n <= MAX_AMOUNT ? n : null;
}
