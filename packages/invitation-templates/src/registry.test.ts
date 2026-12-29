import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, cpSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { INJECTED_KEYS, validateContent } from "@app/invitation-schema";
import { LOCALES } from "@app/shared/locale";
import { describe, expect, it } from "vitest";
import { copyAssets, generatedSource, loadTemplate, missingFiles, REQUIRED_FILES, templateDirs } from "./codegen.js";
import { getTemplate, listTemplates } from "./registry.js";
import { PRINT_FORMATS } from "./print-formats.js";
import { renderPrintDocument } from "./print.js";
import { renderInvitation, type RenderData, type UiPrintKey } from "./render.js";

const pkgDir = fileURLToPath(new URL("..", import.meta.url));
const templatesDir = join(pkgDir, "templates");
// What `gen` reads: the premium folder exists only in an edition that ships premium templates.
const sources = [
  { dir: templatesDir, tier: "free" },
  { dir: join(pkgDir, "templates-premium"), tier: "premium", optional: true },
] as const;
const entries = sources
  .filter((s) => existsSync(s.dir))
  .flatMap((s) => templateDirs(s.dir).map((id) => ({ id, root: s.dir, tier: s.tier })))
  .sort((a, b) => (a.id < b.id ? -1 : 1));
const freeIds = entries.filter((e) => e.tier === "free").map((e) => e.id);
const hasPremium = entries.some((e) => e.tier === "premium");

type Sample = Record<string, unknown> & Pick<RenderData, "events" | "rsvp" | "guest" | "ui">;

function draftOf(sample: object): Record<string, unknown> {
  const draft = structuredClone(sample) as Record<string, unknown>;
  for (const key of INJECTED_KEYS) delete draft[key];
  return draft;
}

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? filesUnder(join(dir, d.name)) : [join(dir, d.name)],
  );
}

describe("registry", () => {
  it("holds every template folder, and the free ones are exactly these three", () => {
    expect(freeIds).toEqual(["jp-yui", "vn-lich-son", "vn-sen-hong"]);
    expect(listTemplates().map((t) => t.id)).toEqual(entries.map((e) => e.id));
  });

  it.runIf(hasPremium)("holds the twenty-five premium templates", () => {
    expect(entries.filter((e) => e.tier === "premium").map((e) => e.id)).toEqual([
      "jp-hanabi", "jp-kingyo", "jp-orizuru", "jp-sakura", "jp-sumi",
      "jp-tsuki", "jp-yohaku", "jp-yuki", "vn-buu-thiep", "vn-cam-thach",
      "vn-den-troi", "vn-dia-than", "vn-dong-duong", "vn-hong-dao", "vn-loan-phung",
      "vn-lua", "vn-nha-kinh", "vn-pho-hoi", "vn-rap-phim", "vn-son-mai",
      "vn-song-bien", "vn-thien-van", "vn-thu-ha-noi", "vn-trau-cau", "vn-vom-hoa-dao",
    ]);
  });

  it("generated/templates.ts is up to date with templates/ (run `pnpm --filter @app/invitation-templates gen`)", () => {
    const committed = readFileSync(join(pkgDir, "src", "generated", "templates.ts"), "utf8");
    expect(committed === generatedSource(sources)).toBe(true);
  });

  it("every template has the tier of its folder", () => {
    expect(listTemplates().map((t) => t.tier)).toEqual(entries.map((e) => e.tier));
    for (const e of entries) expect(getTemplate(e.id)!.tier).toBe(e.tier);
  });

  // Each case copies whole template folders (fonts, photos); on Windows under a parallel turbo run that alone
  // passes the 5 s default.
  describe("template sources", { timeout: 30_000 }, () => {
    function withSources(check: (free: string, premium: string) => void) {
      const tmp = mkdtempSync(join(tmpdir(), "tpl-"));
      try {
        const free = join(tmp, "free");
        const premium = join(tmp, "premium");
        cpSync(join(templatesDir, "vn-lich-son"), join(free, "vn-lich-son"), { recursive: true });
        cpSync(join(templatesDir, "jp-yui"), join(premium, "jp-yui"), { recursive: true });
        check(free, premium);
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
    }
    const tiersIn = (source: string) => [...source.matchAll(/"id": "([a-z-]+)",\n {4}"tier": "(free|premium)"/g)].map((m) => [m[1], m[2]]);

    it("a template takes its tier from the folder it came from, sorted by id across folders", () => {
      withSources((free, premium) => {
        const source = generatedSource([{ dir: free, tier: "free" }, { dir: premium, tier: "premium" }]);
        expect(tiersIn(source)).toEqual([["jp-yui", "premium"], ["vn-lich-son", "free"]]);
        expect(loadTemplate(premium, "jp-yui", "premium").tier).toBe("premium");
        expect(loadTemplate(free, "vn-lich-son").tier).toBe("free");
      });
    });

    it("an optional source folder that does not exist is skipped; any other missing folder is an error", () => {
      withSources((free) => {
        const missing = join(free, "..", "nope");
        const premium = { dir: missing, tier: "premium", optional: true } as const;
        expect(tiersIn(generatedSource([{ dir: free, tier: "free" }, premium]))).toEqual([["vn-lich-son", "free"]]);
        const out = join(free, "..", "out");
        expect(() => copyAssets([{ dir: free, tier: "free" }, premium], out)).not.toThrow();
        expect(() => generatedSource([{ dir: missing, tier: "free" }, premium])).toThrow(/template folder missing: .*nope/);
        expect(() => copyAssets([{ dir: missing, tier: "free" }], out)).toThrow(/template folder missing/);
      });
    });

    it("the same id in two folders stops codegen and names both folders", () => {
      withSources((free, premium) => {
        cpSync(join(free, "vn-lich-son"), join(premium, "vn-lich-son"), { recursive: true });
        const run = () => generatedSource([{ dir: free, tier: "free" }, { dir: premium, tier: "premium" }]);
        expect(run).toThrow(/duplicate template id vn-lich-son/);
        expect(run).toThrow(/free/);
        expect(run).toThrow(/premium/);
      });
    });

    it("copyAssets copies each source's templates into one output folder", () => {
      withSources((free, premium) => {
        const out = join(free, "..", "out");
        copyAssets([{ dir: free, tier: "free" }, { dir: premium, tier: "premium" }], out);
        expect(existsSync(join(out, "vn-lich-son", "style.css"))).toBe(true);
        expect(existsSync(join(out, "jp-yui", "assets"))).toBe(true);
      });
    });
  });

  it("getTemplate returns null for an unknown id", () => {
    expect(getTemplate("nope")).toBeNull();
  });

  it("codegen refuses a folder that lacks a required file", () => {
    const tmp = mkdtempSync(join(tmpdir(), "tpl-"));
    try {
      cpSync(join(templatesDir, "vn-lich-son"), join(tmp, "vn-lich-son"), { recursive: true });
      rmSync(join(tmp, "vn-lich-son", "meta.json"));
      expect(() => generatedSource([{ dir: tmp, tier: "free" }])).toThrow(/vn-lich-son: missing meta\.json/);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  function withMeta(patch: (meta: { secondaryLocale?: unknown; print: { shared?: unknown } }) => void, check: (tmp: string) => void) {
    const tmp = mkdtempSync(join(tmpdir(), "tpl-"));
    try {
      cpSync(join(templatesDir, "vn-lich-son"), join(tmp, "vn-lich-son"), { recursive: true });
      const file = join(tmp, "vn-lich-son", "meta.json");
      const meta = JSON.parse(readFileSync(file, "utf8"));
      patch(meta);
      writeFileSync(file, JSON.stringify(meta));
      check(tmp);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }

  it("codegen reads secondaryLocale and print.shared", () => {
    withMeta(
      (m) => {
        m.secondaryLocale = "ja";
        m.print.shared = true;
      },
      (tmp) => {
        const t = loadTemplate(tmp, "vn-lich-son");
        expect(t.secondaryLocale).toBe("ja");
        expect(t.print?.shared).toBe(true);
      },
    );
  });

  it("codegen rejects a secondaryLocale that is unknown or also in locales", () => {
    withMeta((m) => (m.secondaryLocale = "fr"), (tmp) => expect(() => loadTemplate(tmp, "vn-lich-son")).toThrow(/secondaryLocale/));
    withMeta((m) => (m.secondaryLocale = "vi"), (tmp) => expect(() => loadTemplate(tmp, "vn-lich-son")).toThrow(/secondaryLocale/));
  });

  it("codegen rejects a non-boolean print.shared", () => {
    withMeta((m) => (m.print.shared = "yes"), (tmp) => expect(() => loadTemplate(tmp, "vn-lich-son")).toThrow(/print\.shared/));
  });

  it.runIf(hasPremium)("vn-hong-dao declares lg2, envelope, a5-fold, shared, secondaryLocale ja", () => {
    const meta = listTemplates().find((t) => t.id === "vn-hong-dao")!;
    expect(meta.secondaryLocale).toBe("ja");
    expect(getTemplate("vn-hong-dao")!.print?.formats).toEqual(["lg2", "envelope", "a5-fold"]);
    expect(getTemplate("vn-hong-dao")!.print?.shared).toBe(true);
  });

  it.runIf(hasPremium)("vn-vom-hoa-dao is bilingual (secondaryLocale ja) and has no print set", () => {
    const meta = listTemplates().find((t) => t.id === "vn-vom-hoa-dao")!;
    expect(meta.secondaryLocale).toBe("ja");
    expect(getTemplate("vn-vom-hoa-dao")!.print).toBeNull();
  });

  it("secondaryLocale defaults to null and shared to false where meta omits them", () => {
    const bilingual = ["vn-hong-dao", "vn-vom-hoa-dao"];
    for (const meta of listTemplates().filter((t) => !bilingual.includes(t.id))) expect(meta.secondaryLocale).toBeNull();
    for (const { id } of entries.filter((e) => !bilingual.includes(e.id))) {
      const p = getTemplate(id)!.print;
      if (p) expect(p.shared).toBe(false);
    }
  });

  it("lists lg2 and envelope next to the existing print formats", () => {
    expect([...PRINT_FORMATS]).toEqual(["a5", "a6", "a5-fold", "lg2", "envelope"]);
  });
});

describe.each(entries)("$id", ({ id, root, tier }) => {
  const dir = join(root, id);
  const tpl = getTemplate(id)!;
  const sample = tpl.sample as Sample;

  it("has every required file", () => {
    expect(missingFiles(dir)).toEqual([]);
    expect(REQUIRED_FILES.length).toBe(7);
  });

  it("meta: family matches the id prefix, locales are supported, preview exists", () => {
    const meta = listTemplates().find((t) => t.id === id)!;
    expect(meta.family).toBe(id.split("-")[0]);
    expect(meta.locales.every((l) => (LOCALES as readonly string[]).includes(l))).toBe(true);
    expect(meta.previewPath.startsWith(`/t/${id}/`)).toBe(true);
    expect(existsSync(join(dir, meta.previewPath.slice(`/t/${id}/`.length)))).toBe(true);
    expect(loadTemplate(root, id, tier)).toEqual(tpl);
  });

  it("sample minus injected keys passes validateContent", () => {
    expect(validateContent(tpl.family, tpl.schema, draftOf(sample))).toEqual({ ok: true });
  });

  // Indexing is the app's call per wedding (`weddings.noindex` → X-Robots-Tag); a meta tag would override it.
  it("carries no robots meta", () => {
    expect(tpl.html).not.toMatch(/<meta[^>]+name=["']?robots/i);
  });

  it("a draft with an unknown root key fails (unevaluatedProperties)", () => {
    expect(validateContent(tpl.family, tpl.schema, { ...draftOf(sample), bogus: 1 }).ok).toBe(false);
  });

  it("renders the sample with no unresolved path", () => {
    const data: RenderData = {
      content: draftOf(sample),
      events: sample.events,
      rsvp: sample.rsvp,
      guest: sample.guest,
      ui: sample.ui,
      rsvpAction: `/g/token/rsvp`,
      baseHref: `/t/${id}/`,
      giftQr: "",
    };
    expect(renderInvitation(tpl, data, { fileUrl: (f) => `/api/public/files/${f}` }).unresolved).toEqual([]);
  });

  it("every static asset the template, its CSS or its sample references exists in the folder", () => {
    const refs = [...tpl.html.matchAll(/(?:src|href)="(assets\/[^"#?]+|[\w-]+\.(?:css|js))"/g)].map((m) => m[1]!);
    for (const css of [join(dir, "style.css"), ...filesUnder(join(dir, "assets")).filter((f) => f.endsWith(".css"))]) {
      const base = posix.relative(dir.replace(/\\/g, "/"), dirname(css).replace(/\\/g, "/"));
      for (const m of readFileSync(css, "utf8").matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) {
        if (!/^(data:|https?:|#)/.test(m[1]!)) refs.push(posix.normalize(posix.join(base, m[1]!)));
      }
    }
    const strings = JSON.stringify(sample).match(/"assets\/[^"]+"/g) ?? [];
    refs.push(...strings.map((s) => JSON.parse(s) as string));
    expect(refs.length).toBeGreaterThan(0);
    for (const ref of new Set(refs)) {
      expect(existsSync(join(dir, ref)) && statSync(join(dir, ref)).isFile(), ref).toBe(true);
    }
  });

  it("content.sample.json carries no print-only keys, so draft seeds stay clean", () => {
    const s = sample as { guest?: Record<string, unknown>; gift?: Record<string, unknown>; ui?: Record<string, unknown> };
    expect(s.guest?.code).toBeUndefined();
    expect(s.guest?.qr).toBeUndefined();
    expect(s.gift?.qr).toBeUndefined();
    expect(s.ui?.print).toBeUndefined();
  });

  // A template without meta.print (vn-vom-hoa-dao) has no print set; the print routes answer 409 for it.
  describe.skipIf(!tpl.print)("print variant", () => {
    const print = tpl.print!;
    type PrintSample = { guest: { code: string; qr: string }; gift: { qr: string }; ui: { print: Record<UiPrintKey, string> } };
    const overlay = (print?.sample ?? {}) as PrintSample;

    it("declares at least one format", () => {
      expect(print.formats.length).toBeGreaterThan(0);
    });

    it.each(PRINT_FORMATS.flatMap((f) => [[f, false], [f, true]] as const))("renders %s (bleed %s) with no unresolved path", (format, bleed) => {
      if (!print.formats.includes(format)) return;
      const data: RenderData = {
        content: draftOf(sample),
        events: sample.events,
        rsvp: sample.rsvp,
        guest: sample.guest,
        ui: sample.ui,
        rsvpAction: null,
        baseHref: `/t/${id}/`,
        giftQr: overlay.gift.qr,
      };
      const out = renderPrintDocument(tpl, [{ data, guestCode: overlay.guest.code, guestQr: overlay.guest.qr }], {
        fileUrl: (f) => `/api/public/files/${f}`,
        format,
        bleed,
        uiPrint: overlay.ui.print,
      });
      expect(out.unresolved).toEqual([]);
      expect(out.html).toContain(overlay.guest.code);
      // JP samples carry no gift QR (no VietQR for a JP account): only the personal-link QR then.
      expect(out.html.match(/<svg/g)?.length ?? 0).toBeGreaterThanOrEqual(overlay.gift.qr === "" ? 1 : 2);
    });

    it("print.css has a named page with and without bleed for every declared format", () => {
      const css = readFileSync(join(dir, "print.css"), "utf8");
      for (const f of print.formats) {
        expect(css, f).toMatch(new RegExp(`@page\\s+${f}\\s*\\{`));
        expect(css, `${f}-bleed`).toMatch(new RegExp(`@page\\s+${f}-bleed\\s*\\{`));
      }
    });

    it("print.html has no script and no id (batches concatenate card bodies)", () => {
      expect(print.html).not.toMatch(/<script/i);
      expect(print.html).not.toMatch(/\sid=/i);
    });

    it("every asset print.html and print.css reference exists in the folder", () => {
      const refs = [...print.html.matchAll(/(?:src|href)="(assets\/[^"#?]+|[\w-]+\.css)"/g)].map((m) => m[1]!);
      for (const m of readFileSync(join(dir, "print.css"), "utf8").matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) {
        if (!/^(data:|https?:|#)/.test(m[1]!)) refs.push(posix.normalize(m[1]!));
      }
      for (const ref of new Set(refs)) {
        expect(existsSync(join(dir, ref)) && statSync(join(dir, ref)).isFile(), ref).toBe(true);
      }
    });
  });
});
