import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SourceLink } from "./source-link";

describe("SourceLink", () => {
  it("links to the edition's source repository in a new tab", () => {
    const html = renderToStaticMarkup(<SourceLink url="https://example.com/org/app" label="Mã nguồn (AGPL-3.0)" />);
    expect(html).toContain('href="https://example.com/org/app"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain("Mã nguồn (AGPL-3.0)");
  });

  it("renders nothing for an edition that offers no source", () => {
    expect(renderToStaticMarkup(<SourceLink url={null} label="Mã nguồn" />)).toBe("");
  });
});
