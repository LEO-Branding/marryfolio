import { InvalidSettingsError } from "../errors.js";

export function buildSender(o: { displayName: string; replyTo: string; mailDomain: string }): {
  from: string;
  replyTo: string;
} {
  // A raw line break would let the name inject extra headers.
  if (/[\r\n]/.test(o.displayName)) throw new InvalidSettingsError("mailFromName");
  const address = `no-reply@${o.mailDomain}`;
  return {
    from: `"${o.displayName.replace(/[\\"]/g, "\\$&")}" <${address}>`,
    replyTo: o.replyTo === "" ? address : o.replyTo,
  };
}

export const escapeHtml = (s: string): string =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

export function textToHtml(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .trim()
    .split(/\n[ \t]*\n+/)
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
    .join("");
}
