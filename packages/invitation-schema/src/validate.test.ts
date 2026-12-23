import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import core from "./core.schema.json" with { type: "json" };
import { INJECTED_KEYS, validateContent } from "./validate.js";

// The vendored templates live in the sibling package; reading them from disk keeps this package free of a
// dependency cycle (invitation-templates depends on invitation-schema).
const templatesDir = new URL("../../invitation-templates/templates/", import.meta.url);
const premiumDir = new URL("../../invitation-templates/templates-premium/", import.meta.url);
// An edition without premium templates has no templates-premium folder. The family is the id's prefix.
const TEMPLATES = [templatesDir, premiumDir]
  .filter((dir) => existsSync(dir))
  .flatMap((dir) =>
    readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => [d.name, d.name.startsWith("vn-") ? "vn" : "jp", dir] as const),
  );

function readJson(id: string, file: string, dir: URL = templatesDir): Record<string, unknown> {
  return JSON.parse(readFileSync(new URL(`${id}/${file}`, dir), "utf8")) as Record<string, unknown>;
}

function draftOf(sample: Record<string, unknown>): Record<string, unknown> {
  const draft = structuredClone(sample);
  for (const key of INJECTED_KEYS) delete draft[key];
  return draft;
}

describe("validateContent", () => {
  it.each(TEMPLATES)("%s sample minus injected keys passes", (id, family, dir) => {
    const result = validateContent(family, readJson(id, "content.schema.json", dir), draftOf(readJson(id, "content.sample.json", dir)));
    expect(result).toEqual({ ok: true });
  });

  it("a draft missing couple.groom.name fails with that path", () => {
    const draft = draftOf(readJson("vn-lich-son", "content.sample.json"));
    delete (draft.couple as { groom: Record<string, unknown> }).groom.name;
    const result = validateContent("vn", readJson("vn-lich-son", "content.schema.json"), draft);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.map((i) => i.path)).toContain("couple.groom.name");
  });

  it("an app-injected key in the draft is rejected (unevaluatedProperties)", () => {
    const sample = readJson("vn-lich-son", "content.sample.json");
    const draft = { ...draftOf(sample), events: sample.events };
    const result = validateContent("vn", readJson("vn-lich-son", "content.schema.json"), draft);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.map((i) => i.path)).toContain("events");
  });

  it("locale stays validated against the template enum", () => {
    const draft = { ...draftOf(readJson("vn-lich-son", "content.sample.json")), locale: "ja" };
    const result = validateContent("vn", readJson("vn-lich-son", "content.schema.json"), draft);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.map((i) => i.path)).toContain("locale");
  });

  it("a family that does not match the template is an issue", () => {
    const result = validateContent("jp", readJson("vn-lich-son", "content.schema.json"), draftOf(readJson("vn-lich-son", "content.sample.json")));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues).toContainEqual({ path: "template", message: expect.stringContaining("vn") });
  });

  it("non-object content fails instead of throwing", () => {
    const result = validateContent("vn", readJson("vn-lich-son", "content.schema.json"), "nope");
    expect(result.ok).toBe(false);
  });

  it("never mutates the schemas it is given", () => {
    const schema = readJson("jp-yui", "content.schema.json");
    const schemaBefore = structuredClone(schema);
    const coreBefore = structuredClone(core);
    validateContent("jp", schema, draftOf(readJson("jp-yui", "content.sample.json")));
    expect(schema).toEqual(schemaBefore);
    expect(core).toEqual(coreBefore);
  });

  it("stays strict: an unknown keyword in a template schema throws", () => {
    const schema = readJson("vn-lich-son", "content.schema.json");
    const properties = schema.properties as Record<string, unknown>;
    const bad = { ...schema, properties: { ...properties, extra: { type: "string", madeUpKeyword: true } } };
    expect(() => validateContent("vn", bad, {})).toThrow(/madeUpKeyword/);
  });

  it("accepts the x-accept upload hint on an image slot", () => {
    const schema = readJson("vn-lich-son", "content.schema.json");
    const properties = schema.properties as Record<string, unknown>;
    const withHint = { ...schema, properties: { ...properties, extra: { type: "string", "x-accept": "image/png,image/webp" } } };
    expect(() => validateContent("vn", withHint, {})).not.toThrow();
  });

  it("rejects a draft carrying a nested app-sourced value (gift.qr)", () => {
    expect((core.properties.gift.properties as Record<string, { "x-source"?: string }>).qr?.["x-source"]).toBe("app");
    const draft = draftOf(readJson("vn-lich-son", "content.sample.json"));
    (draft.gift as Record<string, unknown>).qr = "000201...";
    const result = validateContent("vn", readJson("vn-lich-son", "content.schema.json"), draft);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.map((i) => i.path)).toContain("gift.qr");
  });

  it("a gift account accepts bankBin and side, and rejects a malformed bankBin", () => {
    const schema = readJson("vn-lich-son", "content.schema.json");
    const account = { label: "Chú rể", bankName: "Vietcombank", accountNumber: "0011001234567", accountName: "NGUYEN VAN A" };
    const withGift = (extra: Record<string, unknown>) => ({
      ...draftOf(readJson("vn-lich-son", "content.sample.json")),
      gift: { enabled: true, accounts: [{ ...account, ...extra }] },
    });
    expect(validateContent("vn", schema, withGift({ bankBin: "970436", side: "groom" }))).toEqual({ ok: true });
    const bad = validateContent("vn", schema, withGift({ bankBin: "97043" }));
    expect(bad.ok).toBe(false);
    if (bad.ok) return;
    expect(bad.issues.map((i) => i.path)).toContain("gift.accounts.0.bankBin");
  });

  it("pins the injected key set to the core schema's x-source: app keys", () => {
    const tagged = Object.entries(core.properties)
      .filter(([, v]) => (v as { "x-source"?: string })["x-source"] === "app")
      .map(([k]) => k);
    expect([...INJECTED_KEYS].sort()).toEqual(tagged.sort());
  });
});
