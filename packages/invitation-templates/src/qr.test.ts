import { encode } from "uqr";
import { describe, expect, it } from "vitest";
import { QR_MAX_CHARS, qrSvgMarkup, qrSvgPath } from "./qr.js";

// Verbatim copy of `qrSvg` from the templates repo (tools/render.ts),
// the reference the app must match byte for byte.
function referenceQrSvg(text: string): string {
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
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img"><path fill="currentColor" d="${d}"/></svg>`;
}

/** Dark cells drawn by a path made only of `M{x} {y}h{run}v1h-{run}z` segments. */
function cellsOf(d: string): Set<string> {
  const cells = new Set<string>();
  const re = /M(\d+) (\d+)h(\d+)v1h-(\d+)z/g;
  let consumed = 0;
  for (const m of d.matchAll(re)) {
    expect(m.index).toBe(consumed);
    consumed += m[0].length;
    const [x, y, run] = [Number(m[1]), Number(m[2]), Number(m[3])];
    expect(Number(m[4])).toBe(run);
    for (let i = 0; i < run; i++) cells.add(`${x + i},${y}`);
  }
  expect(consumed).toBe(d.length);
  return cells;
}

const URL = "https://thiep.example/g/abc";

describe("qrSvgPath", () => {
  it("matches the templates repo pins: version 3 URL is 37 modules wide and starts at the finder pattern", () => {
    const qr = qrSvgPath(URL)!;
    expect(qr.size).toBe(37);
    expect(qr.d.startsWith("M4 4h7")).toBe(true);
  });

  it("draws exactly the dark modules of the encoded matrix", () => {
    const text = "MUNGCUOI K7M4Q 00020101021138570010A000000727";
    const { size, data } = encode(text, { ecc: "M", border: 4 });
    const qr = qrSvgPath(text)!;
    expect(qr.size).toBe(size);
    const expected = new Set<string>();
    data.forEach((row, y) => row.forEach((dark, x) => dark && expected.add(`${x},${y}`)));
    expect(cellsOf(qr.d)).toEqual(expected);
  });

  it("returns null for empty or over-long text", () => {
    expect(qrSvgPath("")).toBeNull();
    expect(qrSvgPath("a".repeat(QR_MAX_CHARS + 1))).toBeNull();
    expect(qrSvgPath("a".repeat(QR_MAX_CHARS))).not.toBeNull();
  });
});

describe("qrSvgMarkup", () => {
  it("is byte-identical to the templates repo reference for a URL, UTF-8 text and a VietQR-like payload", () => {
    for (const text of [URL, "Mã thiệp 招待コード", "00020101021138570010A00000072701270006970436011312345678"]) {
      expect(qrSvgMarkup(text)).toBe(referenceQrSvg(text));
    }
  });

  it("never echoes the encoded text into the markup", () => {
    expect(qrSvgMarkup('"><script>alert(1)</script>')).not.toContain("<script");
  });

  it("returns null for empty text", () => {
    expect(qrSvgMarkup("")).toBeNull();
  });
});
