export function formatVnd(n: number | bigint): string {
  const neg = n < 0;
  const abs = (typeof n === "bigint" ? (neg ? -n : n) : Math.abs(Math.trunc(n)))
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${neg ? "-" : ""}${abs} ₫`;
}

// Deterministic on purpose: Intl output differs across Node ICU builds, and the
// gifts and budget screens must render identical strings on every host.
export function formatMoney(amount: number, currency: string): string {
  if (currency === "VND") return formatVnd(amount);
  const neg = amount < 0;
  const abs = Math.abs(Math.trunc(amount))
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const sign = neg ? "-" : "";
  if (currency === "JPY") return `${sign}${abs}円`;
  return `${sign}${abs} ${currency}`;
}

export { formatDateIn, formatDateTimeIn, formatDateTimeLocale } from "./format-tz.js";
