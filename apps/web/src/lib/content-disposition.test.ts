import { describe, expect, it } from "vitest";
import { attachmentDisposition, encodeFilenameStar, inlineDisposition } from "./content-disposition";

describe("encodeFilenameStar", () => {
  it("escapes the characters encodeURIComponent leaves alone", () => {
    expect(encodeFilenameStar("a'b(c)d*e.pdf")).toBe("a%27b%28c%29d%2Ae.pdf");
  });
  it("escapes spaces and non-ASCII as UTF-8", () => {
    expect(encodeFilenameStar("Hợp đồng 01.pdf")).toBe("H%E1%BB%A3p%20%C4%91%E1%BB%93ng%2001.pdf");
  });
  it("cannot carry header-injection characters", () => {
    const out = encodeFilenameStar('a\r\nSet-Cookie: x=1";');
    expect(out).toBe("a%0D%0ASet-Cookie%3A%20x%3D1%22%3B");
  });
});

describe("attachmentDisposition", () => {
  it("builds the attachment header with filename*", () => {
    expect(attachmentDisposition("Hợp đồng.pdf")).toBe(
      "attachment; filename*=UTF-8''H%E1%BB%A3p%20%C4%91%E1%BB%93ng.pdf",
    );
  });
});

describe("inlineDisposition", () => {
  it("builds the inline header with the same filename* encoding", () => {
    expect(inlineDisposition("a b.mp3")).toBe("inline; filename*=UTF-8''a%20b.mp3");
  });
});
