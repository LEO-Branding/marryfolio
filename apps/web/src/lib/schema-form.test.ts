import { describe, expect, it } from "vitest";
import { INJECTED_KEYS, validateContent } from "@app/invitation-schema";
import { getTemplate, listTemplates } from "@app/invitation-templates";
import { sampleImageLeftovers } from "@app/module-wedding/sample-text";
import { contentToFormValues, fieldLabelAtPath, imageFieldAtPath, formDataToContent, readForm, schemaToFields, type FieldSpec } from "./schema-form";

const SCHEMA = {
  type: "object",
  required: ["title"],
  properties: {
    title: { type: "string", maxLength: 50, "x-title": { vi: "Tiêu đề", ja: "タイトル" } },
    body: { type: "string", format: "textarea", "x-title": { vi: "Nội dung", ja: "本文" } },
    day: { type: "string", format: "date", title: "Day" },
    shown: { type: "boolean", "x-title": { vi: "Hiện", ja: "表示" } },
    items: {
      type: "array",
      maxItems: 3,
      "x-title": { vi: "Mục", ja: "項目" },
      items: {
        type: "object",
        required: ["name"],
        properties: {
          name: { type: "string", "x-title": { vi: "Tên", ja: "名前" } },
          note: { type: "string", description: "Free note" },
        },
      },
    },
  },
};

const form = (entries: [string, string][]) => {
  const f = new FormData();
  for (const [k, v] of entries) f.append(k, v);
  return f;
};

const byKey = (fields: FieldSpec[], key: string) => fields.find((f) => f.key === key)!;

describe("schemaToFields", () => {
  it("maps string, textarea, date, boolean and an array of objects, with ja labels", () => {
    const fields = schemaToFields(SCHEMA, "ja");
    expect(fields.map((f) => [f.key, f.kind, f.label, f.required])).toEqual([
      ["title", "string", "タイトル", true],
      ["body", "textarea", "本文", false],
      ["day", "date", "Day", false],
      ["shown", "boolean", "表示", false],
      ["items", "array", "項目", false],
    ]);
    expect(byKey(fields, "title")).toMatchObject({ maxLength: 50 });
    const items = byKey(fields, "items");
    expect(items).toMatchObject({ kind: "array", maxItems: 3 });
    if (items.kind !== "array") throw new Error("array");
    expect(items.fields.map((f) => [f.key, f.kind, f.label, f.required])).toEqual([
      ["name", "string", "名前", true],
      ["note", "string", "Free note", false],
    ]);
  });

  it("vi labels for the same schema", () => {
    expect(schemaToFields(SCHEMA, "vi")[0]!.label).toBe("Tiêu đề");
  });

  it("a real template schema: refs into the core resolve, x-widget hints apply, injected keys and locale are skipped", () => {
    const tpl = getTemplate("jp-yui")!;
    const fields = schemaToFields(tpl.schema, "ja");
    const keys = fields.map((f) => f.key);
    for (const k of ["template", "events", "guest", "rsvp", "ui", "locale", "$schema"]) expect(keys).not.toContain(k);
    expect(keys).toEqual(expect.arrayContaining(["share", "couple", "families", "message", "gallery", "gift", "letter", "labels"]));

    const couple = byKey(fields, "couple");
    if (couple.kind !== "object") throw new Error("object");
    expect(couple.label).toBe("新郎新婦");
    const groom = byKey(couple.fields, "groom");
    if (groom.kind !== "object") throw new Error("object");
    expect(groom.label).toBe("新郎");
    expect(byKey(groom.fields, "name")).toMatchObject({ kind: "string", label: "表示名", required: true });
    expect(byKey(groom.fields, "reading")).toMatchObject({ kind: "string", label: "ふりがな", required: false });

    const share = byKey(fields, "share");
    if (share.kind !== "object") throw new Error("object");
    expect(byKey(share.fields, "image")).toMatchObject({ kind: "image", label: "プレビュー画像" });

    const letter = byKey(fields, "letter");
    if (letter.kind !== "object") throw new Error("object");
    expect(byKey(letter.fields, "body")).toMatchObject({ kind: "textarea", label: "本文" });

    const families = byKey(fields, "families");
    if (families.kind !== "array") throw new Error("array");
    expect(byKey(families.fields, "side")).toMatchObject({ kind: "select", options: ["groom", "bride", "both"] });
    const members = byKey(families.fields, "members");
    expect(members).toMatchObject({ kind: "array", label: "家族", maxItems: 6 });
    expect(byKey(families.fields, "address")).toMatchObject({ kind: "textarea" });
  });
});

describe("formDataToContent", () => {
  const fields = schemaToFields(SCHEMA, "vi");

  it("round-trips a 2-item array", () => {
    const content = {
      title: "Chào",
      body: "Dòng 1\nDòng 2",
      day: "2027-01-02",
      shown: true,
      items: [
        { name: "A", note: "một" },
        { name: "B", note: "hai" },
      ],
    };
    expect(formDataToContent(fields, form(contentToFormValues(fields, content)))).toEqual(content);
  });

  it("removing item 0 keeps item 1's values", () => {
    const entries = contentToFormValues(fields, {
      title: "x",
      shown: false,
      items: [
        { name: "A", note: "một" },
        { name: "B", note: "hai" },
      ],
    });
    const without0 = entries.filter(([k]) => !k.startsWith("items.0."));
    expect(formDataToContent(fields, form(without0))).toEqual({ title: "x", shown: false, items: [{ name: "B", note: "hai" }] });
  });

  it("orders items by index numerically and keeps an empty row the user added", () => {
    const out = formDataToContent(
      fields,
      form([
        ["items.10.name", "ten"],
        ["items.2.name", "two"],
        ["items.11._item", "1"],
      ]),
    );
    expect(out.items).toEqual([{ name: "two" }, { name: "ten" }, {}]);
  });

  it("blank text is omitted (so required fields report), CRLF becomes LF, unchecked boolean is false", () => {
    expect(formDataToContent(fields, form([["title", "  "], ["body", "a\r\nb"]]))).toEqual({
      body: "a\nb",
      shown: false,
      items: [],
    });
  });

  it("images: an uploaded file id wins over a URL; neither omits the key", () => {
    const tpl = getTemplate("vn-lich-son")!;
    const share = schemaToFields(tpl.schema, "vi").filter((f) => f.key === "share");
    const base: [string, string][] = [
      ["share.title", "T"],
      ["share.description", "D"],
    ];
    expect(formDataToContent(share, form([...base, ["share.image", "assets/share.jpg"]]))).toEqual({
      share: { title: "T", description: "D", image: "assets/share.jpg" },
    });
    expect(
      formDataToContent(share, form([...base, ["share.image", "assets/share.jpg"], ["share.image.fileId", "f-1"]])),
    ).toEqual({ share: { title: "T", description: "D", image: { fileId: "f-1" } } });
    expect(formDataToContent(share, form(base))).toEqual({ share: { title: "T", description: "D" } });
    expect(contentToFormValues(share, { share: { title: "T", description: "D", image: { fileId: "f-1" } } })).toContainEqual([
      "share.image.fileId",
      "f-1",
    ]);
  });

  it("readForm maps content paths back to input names after a row is removed", () => {
    const entries = contentToFormValues(fields, {
      title: "x",
      items: [{ name: "A" }, { name: "B", note: "hai" }],
    }).filter(([k]) => !k.startsWith("items.0.") && k !== "items.1.name");
    const { content, formName } = readForm(fields, form(entries));
    // Row 1 is now content position 0 and its blank required name is reported there.
    expect(content.items).toEqual([{ note: "hai" }]);
    expect(formName("items.0.name")).toBe("items.1.name");
    expect(formName("items.0")).toBe("items.1");
    expect(formName("title")).toBe("title");
    expect(formName("items.5.name")).toBe("items.5.name");
  });

  it("readForm maps nested array rows (families.N.members.M)", () => {
    const tpl = getTemplate("jp-yui")!;
    const fields = schemaToFields(tpl.schema, "ja");
    const families = [
      { side: "groom", label: "新郎側", members: [{ prefix: "父", name: "一" }] },
      { side: "bride", label: "新婦側", members: [{ prefix: "父", name: "二" }, { prefix: "母", name: "三" }] },
    ];
    const entries = contentToFormValues(fields, { families }).filter(
      ([k]) => !k.startsWith("families.0.") && !k.startsWith("families.1.members.0.") && k !== "families.1.members.1.name",
    );
    const { content, formName } = readForm(fields, form(entries));
    expect(content.families).toEqual([{ side: "bride", label: "新婦側", members: [{ prefix: "母", deceased: false }] }]);
    expect(formName("families.0.members.0.name")).toBe("families.1.members.1.name");
    expect(formName("families.0.label")).toBe("families.1.label");
  });

  it("a template sample round-trips through the generated form (blank strings aside)", () => {
    const tpl = getTemplate("jp-yui")!;
    const fields = schemaToFields(tpl.schema, "ja");
    // The form cannot tell "" from absent; the sample has a few "" (music.src, gift.note).
    const sample = JSON.parse(JSON.stringify(tpl.sample, (_k, v: unknown) => (v === "" ? undefined : v))) as Record<string, unknown>;
    const editable = Object.fromEntries(fields.map((f) => [f.key, sample[f.key]]).filter(([, v]) => v !== undefined));
    expect(formDataToContent(fields, form(contentToFormValues(fields, editable)))).toEqual(editable);
  });

  // The couple editor saves what readForm reads, where a blank field is an absent key.
  it.each(listTemplates().map((m) => [m.id] as const))("%s sample saves through the editor form and validates", (id) => {
    const tpl = getTemplate(id)!;
    const sample = structuredClone(tpl.sample) as Record<string, unknown>;
    for (const key of INJECTED_KEYS) delete sample[key];
    const fields = schemaToFields(tpl.schema, "vi");
    const { content } = readForm(fields, form(contentToFormValues(fields, sample)));
    const result = validateContent(tpl.family, tpl.schema, { ...content, locale: (tpl.sample as { locale: string }).locale });
    expect(result).toEqual({ ok: true });
  });
});

describe("imageFieldAtPath", () => {
  it.skipIf(!getTemplate("vn-vom-hoa-dao"))("is true for image fields only, so a kept default music track is not a sample image", () => {
    const tpl = getTemplate("vn-vom-hoa-dao");
    if (!tpl) throw new Error("vn-vom-hoa-dao is not registered");
    const fields = schemaToFields(tpl.schema, "vi");
    const leftovers = sampleImageLeftovers(tpl.sample).filter((p) => imageFieldAtPath(fields, p));
    expect(leftovers).toContain("share.image");
    expect(leftovers).not.toContain("music.src");
    expect(imageFieldAtPath(fields, "music.src")).toBe(false);
    expect(imageFieldAtPath(fields, "share.image")).toBe(true);
    expect(imageFieldAtPath(fields, "nope.x")).toBe(false);
  });
});

describe("fieldLabelAtPath", () => {
  const fields: FieldSpec[] = [
    { key: "share", label: "Chia sẻ", required: false, kind: "object", fields: [{ key: "image", label: "Ảnh chia sẻ", required: false, kind: "image" }] },
    {
      key: "gallery",
      label: "Album",
      required: false,
      kind: "array",
      itemLabel: "Ảnh",
      fields: [{ key: "image", label: "Tệp ảnh", required: false, kind: "image" }],
    },
  ];
  it("joins the parent labels and numbers array rows", () => {
    expect(fieldLabelAtPath(fields, "share.image")).toBe("Chia sẻ › Ảnh chia sẻ");
    expect(fieldLabelAtPath(fields, "gallery.1.image")).toBe("Album 2 › Tệp ảnh");
  });
  it("is null for a path that is not a field", () => {
    expect(fieldLabelAtPath(fields, "nope.image")).toBeNull();
    expect(fieldLabelAtPath(fields, "gallery.image")).toBeNull();
  });
});
