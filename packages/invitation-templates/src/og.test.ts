import { describe, expect, it } from "vitest";
import { absoluteOgUrls } from "./og.js";

const doc = (head: string) => `<!doctype html><html><head>${head}</head><body><img src="assets/a.jpg"></body></html>`;
const opts = { baseUrl: "https://thiep.example.test/", templateId: "vn-lich-son" };

describe("absoluteOgUrls", () => {
  it("resolves a template-relative og:image against /t/<templateId>/ and a public file path against the origin", () => {
    const out = absoluteOgUrls(
      doc('<meta property="og:image" content="assets/share.jpg"><meta property="og:url" content="/api/public/files/f-1">'),
      opts,
    );
    expect(out).toContain('<meta property="og:image" content="https://thiep.example.test/t/vn-lich-son/assets/share.jpg">');
    expect(out).toContain('<meta property="og:url" content="https://thiep.example.test/api/public/files/f-1">');
  });

  it("keeps a base URL path prefix", () => {
    const out = absoluteOgUrls(doc('<meta property="og:image" content="/api/public/files/f-1">'), {
      baseUrl: "https://example.test/app",
      templateId: "x",
    });
    expect(out).toContain('content="https://example.test/app/api/public/files/f-1"');
  });

  it("leaves absolute URLs, empty values, text properties, other metas and the body untouched", () => {
    const out = absoluteOgUrls(
      doc(
        '<meta property="og:image" content="https://cdn.example.test/x.jpg">' +
          '<meta property="og:image:secure_url" content="">' +
          '<meta property="og:title" content="Minh và Lan">' +
          '<meta name="description" content="assets/x">' +
          '<meta property="og:image:url">',
      ),
      opts,
    );
    expect(out).toContain('<meta property="og:image" content="https://cdn.example.test/x.jpg">');
    expect(out).toContain('<meta property="og:image:secure_url" content="">');
    expect(out).toContain('<meta property="og:title" content="Minh và Lan">');
    expect(out).toContain('<meta name="description" content="assets/x">');
    expect(out).toContain('<meta property="og:image:url">');
    expect(out).toContain('<img src="assets/a.jpg">');
  });
});
