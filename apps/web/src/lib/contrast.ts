/** WCAG 2.x contrast helpers for the design tokens in globals.css. */

function channel(v: number): number {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) throw new Error(`Not a #RRGGBB colour: ${hex}`);
  const n = parseInt(m[1]!, 16);
  return (
    0.2126 * channel((n >> 16) & 255) +
    0.7152 * channel((n >> 8) & 255) +
    0.0722 * channel(n & 255)
  );
}

export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

/** Body of the first block whose selector starts with `header`, nested blocks included. */
function blockBody(css: string, header: RegExp): string {
  const m = header.exec(css);
  if (!m) throw new Error(`No CSS block matches ${header}`);
  const open = css.indexOf("{", m.index);
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    if (css[i] === "{") depth++;
    else if (css[i] === "}" && --depth === 0) return css.slice(open + 1, i);
  }
  throw new Error(`Unclosed CSS block for ${header}`);
}

/** Reads `--name: #hex;` declarations of the :root block, the .dark block or the @media print block. */
export function readTokens(
  css: string,
  scope: ":root" | ".dark" | "print",
): Record<string, string> {
  const body =
    scope === "print"
      ? blockBody(css, /@media print\s*\{/)
      : blockBody(css, new RegExp(`^${scope.replace(".", "\\.")}\\s*\\{`, "m"));
  const tokens: Record<string, string> = {};
  for (const m of body.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) {
    tokens[m[1]!] = m[2]!;
  }
  return tokens;
}
