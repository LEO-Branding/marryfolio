import { describe, expect, it } from "vitest";
import { validateContent } from "@app/invitation-schema";
import { getTemplate, listTemplates, type Template } from "@app/invitation-templates";
import { seedDraft, stripInjected } from "./draft.js";

const tpl = (id: string): Template => {
  const t = getTemplate(id);
  if (!t) throw new Error(`no template ${id}`);
  return t;
};

describe("stripInjected", () => {
  it("drops template, events, guest, rsvp, ui and $schema; keeps the rest", () => {
    expect(
      stripInjected({ $schema: "x", template: "t", events: [], guest: {}, rsvp: {}, ui: {}, locale: "vi", labels: {} }),
    ).toEqual({ locale: "vi", labels: {} });
  });
});

describe("seedDraft", () => {
  it("an empty draft becomes a valid draft for every template", () => {
    for (const { id } of listTemplates()) {
      const t = tpl(id);
      const draft = seedDraft(null, t, t.family === "vn" ? "vi" : "ja");
      expect(validateContent(t.family, t.schema, draft), id).toEqual({ ok: true });
      for (const key of ["template", "events", "guest", "rsvp", "ui", "$schema"]) expect(draft, `${id} ${key}`).not.toHaveProperty(key);
    }
  });

  it.skipIf(!getTemplate("vn-hong-dao"))("a new vn-hong-dao draft carries labels.sharedGuestWord, and a draft saved before the key existed still validates", () => {
    const t = tpl("vn-hong-dao");
    const fresh = seedDraft(null, t, "vi");
    expect((fresh.labels as Record<string, unknown>).sharedGuestWord).toBe("Quý Khách");
    expect(validateContent(t.family, t.schema, fresh)).toEqual({ ok: true });

    const { sharedGuestWord: _drop, ...oldLabels } = fresh.labels as Record<string, unknown>;
    const old = { ...fresh, labels: oldLabels };
    expect(validateContent(t.family, t.schema, old)).toEqual({ ok: true });
  });

  it("content.locale is the wedding's default locale when the template supports it, else its first locale", () => {
    expect(seedDraft(null, tpl("jp-yui"), "ja").locale).toBe("ja");
    expect(seedDraft(null, tpl("jp-yui"), "vi").locale).toBe("ja");
    expect(seedDraft(null, tpl("vn-lich-son"), "ja").locale).toBe("vi");
  });

  it("keeps what the couple wrote and fills only what is missing", () => {
    const t = tpl("vn-lich-son");
    const sample = t.sample as { labels: Record<string, string>; share: object };
    const current = {
      couple: { groom: { name: "An", fullName: "Lê An" }, bride: { name: "Bình", fullName: "Trần Bình" } },
      labels: { openCard: "Mở ra", obsoleteKey: "x" },
      message: { body: "Xin chào" },
      events: [{ id: "x" }],
    };
    const draft = seedDraft(current, t, "vi");
    expect(draft.couple).toEqual(current.couple);
    expect(draft.message).toEqual({ body: "Xin chào" });
    expect(draft.share).toEqual(sample.share);
    // Labels take the template's key set: the couple's value where one exists, the sample's for the rest.
    expect(draft.labels).toEqual({ ...sample.labels, openCard: "Mở ra" });
    expect(draft).not.toHaveProperty("events");
    expect(validateContent("vn", t.schema, draft)).toEqual({ ok: true });
  });

  it.skipIf(!getTemplate("jp-sakura"))("switching JP templates keeps the letter and re-keys the labels for the new template", () => {
    const yui = seedDraft(null, tpl("jp-yui"), "ja");
    const letter = { ...(yui.letter as object), body: "本日は" };
    const sakura = tpl("jp-sakura");
    const draft = seedDraft({ ...yui, letter }, sakura, "ja");
    expect(draft.letter).toEqual(letter);
    expect(Object.keys(draft.labels as object).sort()).toEqual(
      Object.keys((sakura.sample as { labels: object }).labels).sort(),
    );
    expect(validateContent("jp", sakura.schema, draft)).toEqual({ ok: true });
  });
});

describe("seedDraft: template switch with a previous template", () => {
  const yui = tpl("jp-yui");
  const yuiSample = yui.sample as { labels: Record<string, string>; families: unknown };
  // A second JP template whose sample differs from jp-yui's, so the test needs only a free template.
  const sakuraSample = {
    ...yuiSample,
    labels: { ...yuiSample.labels, closing: "桜の下でお待ちしています" },
    families: [{ side: "groom", label: "中村家", members: [] }],
  };
  const sakura: Template = { ...yui, id: "jp-other", sample: sakuraSample };

  it("untouched sample labels and families take the new template's sample", () => {
    const draft = seedDraft(seedDraft(null, sakura, "ja"), yui, "ja", sakura);
    expect(draft.families).toEqual(yuiSample.families);
    expect((draft.labels as Record<string, string>).closing).toBe(yuiSample.labels.closing);
    expect(sakuraSample.labels.closing).not.toBe(yuiSample.labels.closing);
  });

  it("edited closing and families stay", () => {
    const first = seedDraft(null, sakura, "ja");
    const edited = {
      ...first,
      families: [{ side: "groom", label: "山田家", members: [] }],
      labels: { ...(first.labels as object), closing: "お待ちしています" },
    };
    const draft = seedDraft(edited, yui, "ja", sakura);
    expect(draft.families).toEqual(edited.families);
    expect((draft.labels as Record<string, string>).closing).toBe("お待ちしています");
  });

  it('a field the form saved as "" counts as untouched against a sample that omits it or holds ""', () => {
    const next = { ...yui, sample: { ...(yui.sample as object), music: { src: "https://x.test/a.mp3", autoplay: true } } };
    const prevOmits = { sample: { ...(sakura.sample as object), music: { autoplay: true } } };
    const prevEmpty = { sample: { ...(sakura.sample as object), music: { src: "", autoplay: true } } };
    const own = { ...seedDraft(null, sakura, "ja"), music: { src: "", autoplay: true } };
    expect(seedDraft(own, next, "ja", prevOmits).music).toEqual({ src: "https://x.test/a.mp3", autoplay: true });
    expect(seedDraft(own, next, "ja", prevEmpty).music).toEqual({ src: "https://x.test/a.mp3", autoplay: true });
    const edited = { ...own, music: { src: "https://mine.test/b.mp3", autoplay: true } };
    expect(seedDraft(edited, next, "ja", prevEmpty).music).toEqual(edited.music);
  });

  it("without a previous template nothing is swapped", () => {
    const first = seedDraft(null, sakura, "ja");
    expect(seedDraft(first, yui, "ja").families).toEqual(sakuraSample.families);
  });
});
