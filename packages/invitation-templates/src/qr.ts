// QR codes for print cards, the guest page and admin screens. The output must stay byte-identical to the templates
// repo's reference renderer (tools/render.ts `qrSvg`), so previews there and pages here draw the same code.
import { encode } from "uqr";

/** Longer text would need a QR version too dense to scan from a printed card. */
export const QR_MAX_CHARS = 1024;

/**
 * ECC level M with a 4-module quiet zone; `d` has one `M{x} {y}h{run}v1h-{run}z` per horizontal run of dark
 * modules, rows top to bottom. Null for empty or over-long text.
 */
export function qrSvgPath(text: string): { size: number; d: string } | null {
  if (text === "" || text.length > QR_MAX_CHARS) return null;
  const { size, data } = encode(text, { ecc: "M", border: 4 });
  let d = "";
  data.forEach((row, y) => {
    for (let x = 0; x < size; ) {
      if (!row[x]) {
        x++;
        continue;
      }
      let run = 1;
      while (x + run < size && row[x + run]) run++;
      d += `M${x} ${y}h${run}v1h-${run}z`;
      x += run;
    }
  });
  return { size, d };
}

/** The QR as SVG markup. Built only from numbers and fixed text, so it is safe to inject as HTML. */
export function qrSvgMarkup(text: string): string | null {
  const qr = qrSvgPath(text);
  if (qr === null) return null;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${qr.size} ${qr.size}" shape-rendering="crispEdges" role="img">` +
    `<path fill="currentColor" d="${qr.d}"/></svg>`
  );
}
