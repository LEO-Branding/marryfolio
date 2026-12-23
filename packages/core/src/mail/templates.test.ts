import { describe, expect, it } from "vitest";
import { coreModule } from "../core-module.js";
import { ValidationError } from "../errors.js";
import { placeholdersOf, renderTemplate } from "./templates.js";

describe("renderTemplate", () => {
  it("renders {{ name }} with spaces", () => {
    const r = renderTemplate("Hi {{ name }}", "Dear {{name}},\n\n{{  name }}", { name: "An" });
    expect(r.subject).toBe("Hi An");
    expect(r.text).toBe("Dear An,\n\nAn");
  });

  it("missing variable throws ValidationError naming it", () => {
    try {
      renderTemplate("s", "{{a}} {{b}}", { a: "1" });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ValidationError);
      expect((err as ValidationError).issues).toEqual([{ path: "b", message: "missing" }]);
    }
  });

  it("collapses newlines in the subject", () => {
    expect(renderTemplate("a\r\nb {{x}}", "b", { x: "1\n2" }).subject).toBe("a b 1 2");
  });

  it("does not expand placeholders inside substituted values", () => {
    expect(renderTemplate("s", "{{a}}", { a: "{{b}}" }).text).toBe("{{b}}");
  });

  it("html escapes <script> from variables", () => {
    const r = renderTemplate("s", "Hi {{name}}", { name: "<script>alert(1)</script>" });
    expect(r.html).not.toContain("<script>");
    expect(r.html).toContain("&lt;script&gt;");
  });

  it("html splits paragraphs and keeps single newlines as <br>", () => {
    expect(renderTemplate("s", "a\nb\n\nc", {}).html).toBe("<p>a<br>b</p><p>c</p>");
  });

  it("autolinks urls after escaping", () => {
    const r = renderTemplate("s", "Open {{u}} now.", { u: "https://x.test/i/abc?a=1&b=2" });
    expect(r.html).toContain(
      '<a href="https://x.test/i/abc?a=1&amp;b=2">https://x.test/i/abc?a=1&amp;b=2</a> now.',
    );
  });

  it("does not let a url break out of the href attribute", () => {
    const r = renderTemplate("s", "{{u}}", { u: 'https://x.test/"onmouseover="a' });
    expect(r.html).not.toContain('"onmouseover');
  });
});

describe("placeholdersOf", () => {
  it("finds unique names", () => {
    expect(placeholdersOf("{{a}} {{ b }} {{a}} {{1x}} {x}")).toEqual(["a", "b"]);
  });
});

describe("core template defaults", () => {
  it("render with exactly their declared variables", () => {
    for (const t of coreModule.mailTemplates ?? []) {
      const vars = Object.fromEntries(Object.keys(t.variables).map((n) => [n, `v_${n}`]));
      const used = new Set([...placeholdersOf(t.defaultSubject), ...placeholdersOf(t.defaultBody)]);
      expect([...used].sort()).toEqual(Object.keys(t.variables).sort());
      expect(() => renderTemplate(t.defaultSubject, t.defaultBody, vars)).not.toThrow();
    }
  });
});
