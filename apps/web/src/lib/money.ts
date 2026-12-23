import { parseAmount } from "@app/module-wedding/gifts";

/** A positive whole amount from what a person typed (`500.000`, `1,500,000 đ`), or null. */
export function parseMoneyInput(raw: string): number | null {
  // VND/JPY have no minor unit: "500.00" is a typo or a decimal habit, never five hundred thousand or five hundred.
  if (/[.,]\d{1,2}\s*(?:vnd|vnđ|[đ₫])?\s*$/i.test(raw.trim())) return null;
  const n = parseAmount(raw);
  return n !== null && n > 0 ? n : null;
}
