import { localize, placeholdersOf, type Localized } from "@app/core";
import { LOCALES } from "@app/shared/locale";
import { describe, expect, it } from "vitest";
import { exportById, importById, modules } from "./index.js";

// Every label a module shows in the UI or in an exported file reads in each UI locale. A plain string would show
// the same text to a Japanese user, so it is not allowed here (core's Localized type still accepts one).
function labelsOf(): [string, Localized][] {
  const out: [string, Localized][] = [];
  for (const m of modules) {
    for (const n of m.nav ?? []) out.push([`${m.id} nav ${n.href}`, n.label]);
    for (const e of m.exports ?? []) {
      out.push([`${m.id} export ${e.id}`, e.label]);
      for (const c of e.columns) out.push([`${m.id} export ${e.id} column ${c.key}`, c.header]);
    }
    for (const i of m.imports ?? []) out.push([`${m.id} import ${i.id}`, i.label]);
    for (const t of m.mailTemplates ?? []) {
      out.push([`${m.id} mail ${t.key}`, t.label]);
      for (const [name, text] of Object.entries(t.variables)) out.push([`${m.id} mail ${t.key} variable ${name}`, text]);
    }
  }
  return out;
}

describe("module labels", () => {
  it("there are labels to check", () => {
    expect(labelsOf().length).toBeGreaterThan(10);
  });

  it.each(labelsOf())("%s has a non-empty label in every locale", (_where, label) => {
    expect(typeof label).toBe("object");
    for (const locale of LOCALES) expect((label as Record<string, string>)[locale]?.trim()).toBeTruthy();
  });

  it("every mail translation uses the same placeholders as its vi text", () => {
    const set = (...s: string[]) => [...new Set(s.flatMap(placeholdersOf))].sort();
    for (const m of modules) {
      for (const t of m.mailTemplates ?? []) {
        const vi = set(t.defaultSubject, t.defaultBody);
        for (const [locale, tr] of Object.entries(t.translations ?? {})) {
          expect(set(tr.subject, tr.body), `${t.key} (${locale})`).toEqual(vi);
        }
      }
    }
  });

  it("a guest export imports back: every exported header of an imported column is an import alias, in each locale", () => {
    const exp = exportById("guests.all")!;
    const imp = importById("guests.create")!;
    for (const col of imp.columns) {
      const header = exp.columns.find((c) => c.key === col.key)?.header;
      expect(header, col.key).toBeDefined();
      for (const locale of LOCALES) {
        expect(col.headers, `${col.key} (${locale})`).toContain(localize(header!, locale).toLowerCase().normalize("NFC"));
      }
    }
  });
});
