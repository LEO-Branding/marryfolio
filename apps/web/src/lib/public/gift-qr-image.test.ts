import { qrSvgPath } from "@app/invitation-templates";
import { describe, expect, it } from "vitest";
import { giftQrSvg } from "./gift-qr-image";

describe("giftQrSvg", () => {
  it("draws the payload's QR in black on a white background, so it scans on any template colour", () => {
    const qr = qrSvgPath("000201PAY")!;
    const svg = giftQrSvg("000201PAY")!;
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(svg).toContain(`viewBox="0 0 ${qr.size} ${qr.size}"`);
    expect(svg).toContain('<rect width="100%" height="100%" fill="#fff"/>');
    expect(svg).toContain(`<path fill="#000" d="${qr.d}"/>`);
  });

  it("is null for an empty payload", () => {
    expect(giftQrSvg("")).toBeNull();
  });
});
