import { describe, expect, it } from "vitest";
import { getTemplate } from "@app/invitation-templates";
import { deriveShare, isSampleValue, sampleImageLeftovers, sampleImageValues, sampleLeftovers } from "./sample-text.js";

type Sample = {
  share: { title: string; description: string };
  couple: { groom: { name: string } };
  families: unknown;
};
const sample = (id: string) => getTemplate(id)!.sample as Sample;

describe("isSampleValue", () => {
  it("matches the value of any template's sample, structurally", () => {
    expect(isSampleValue("share.title", sample("jp-yui").share.title)).toBe(true);
    expect(isSampleValue("share.title", sample("vn-sen-hong").share.title)).toBe(true);
    expect(isSampleValue("families", structuredClone(sample("jp-yui").families))).toBe(true);
  });
  it("rejects edited and empty values", () => {
    expect(isSampleValue("share.title", "An & Bình báo hỷ")).toBe(false);
    expect(isSampleValue("gift.accounts", [])).toBe(false);
    expect(isSampleValue("share.title", "")).toBe(false);
  });
});

describe("sampleLeftovers", () => {
  it("lists the untouched paths and drops the edited ones", () => {
    const s = structuredClone(sample("jp-yui"));
    expect(sampleLeftovers(s)).toEqual(
      expect.arrayContaining([
        "couple.groom.name",
        "couple.bride.fullName",
        "families",
        "share.title",
        "share.description",
        "message",
        "labels.closing",
      ]),
    );
    s.couple.groom.name = "太郎";
    s.share.title = "太郎と花子 結婚式のご案内";
    const left = sampleLeftovers(s);
    expect(left).not.toContain("couple.groom.name");
    expect(left).not.toContain("share.title");
    expect(left).toContain("families");
  });
  it("is empty for content the couple wrote", () => {
    expect(sampleLeftovers({ couple: { groom: { name: "An" } } })).toEqual([]);
  });
  it("a real bride who shares a given name with a sample bride is not flagged", () => {
    expect(sampleLeftovers({ couple: { bride: { name: "美咲" }, groom: { name: "太郎" } } })).toEqual([]);
  });
  it("flags the untouched sample couple, names and full names", () => {
    const { couple } = sample("jp-yui") as unknown as { couple: object };
    expect(sampleLeftovers({ couple: structuredClone(couple) })).toEqual([
      "couple.groom.name",
      "couple.groom.fullName",
      "couple.bride.name",
      "couple.bride.fullName",
    ]);
  });
  it("a stock closing phrase kept with real names, families and message is not flagged", () => {
    const vn = sample("vn-sen-hong") as unknown as { labels: { closing: string } };
    const content = {
      couple: { groom: { name: "An" }, bride: { name: "Bình" } },
      families: [{ label: "Nhà trai" }],
      message: { body: "Xin chào" },
      labels: { closing: vn.labels.closing },
    };
    expect(sampleLeftovers(content)).toEqual([]);
  });
  it("a content block is flagged when another non-share path of the same template still matches", () => {
    const vn = sample("vn-sen-hong") as unknown as { labels: { closing: string }; families: unknown };
    const left = sampleLeftovers({ families: structuredClone(vn.families), labels: { closing: vn.labels.closing } });
    expect(left).toEqual(expect.arrayContaining(["families", "labels.closing"]));
  });
  it("sample share text is not evidence of a sample draft", () => {
    const vn = sample("vn-sen-hong") as unknown as { labels: { closing: string }; share: { title: string; description: string } };
    const content = {
      couple: { groom: { name: "An" }, bride: { name: "Bình" } },
      families: [{ label: "Nhà trai" }],
      message: { body: "Xin chào" },
      share: { title: vn.share.title, description: vn.share.description },
      labels: { closing: vn.labels.closing },
    };
    const left = sampleLeftovers(content);
    expect(left).not.toContain("labels.closing");
    expect(left).toEqual(["share.title", "share.description"]);
  });
  it("an untouched whole sample flags every path it fills", () => {
    const s = sample("jp-yui");
    expect(sampleLeftovers(structuredClone(s))).toEqual(
      expect.arrayContaining(["couple.groom.name", "couple.bride.name", "families", "share.title", "message", "labels.closing"]),
    );
  });
});

describe("deriveShare", () => {
  const content = { couple: { groom: { name: "An" }, bride: { name: "Bình" } } };
  it("vn: names and the main event's local date", () => {
    expect(
      deriveShare(
        content,
        [
          { kind: "vn_le_vu_quy", startsAt: new Date("2026-12-09T01:00:00Z") },
          { kind: "vn_tiec_cuoi", startsAt: new Date("2026-12-10T18:30:00Z") },
        ],
        "vn",
        "Asia/Ho_Chi_Minh",
      ),
    ).toEqual({
      title: "An & Bình báo hỷ",
      // 18:30 UTC on the 10th is 01:30 on the 11th at UTC+7.
      description: "Trân trọng kính mời bạn đến dự lễ cưới ngày 11/12/2026",
    });
  });
  it("jp: names and date", () => {
    expect(
      deriveShare(
        { couple: { groom: { name: "太郎" }, bride: { name: "花子" } } },
        [{ kind: "jp_hiroen", startsAt: new Date("2027-04-17T03:00:00Z") }],
        "jp",
      ),
    ).toEqual({ title: "太郎と花子 結婚式のご案内", description: "2027年4月17日 結婚式のご案内です" });
  });
  it("falls back to the first event when no main kind exists", () => {
    expect(
      deriveShare(content, [{ kind: "other", startsAt: new Date("2026-05-01T05:00:00Z") }], "vn", "UTC").description,
    ).toContain("01/05/2026");
  });
  it("without events the description has no date clause", () => {
    expect(deriveShare(content, [], "vn").description).toBe("Trân trọng kính mời bạn đến dự lễ cưới của chúng tôi");
    expect(deriveShare(content, [], "jp").description).toBe("結婚式のご案内です");
  });
  it("title is empty when a name is missing", () => {
    expect(deriveShare({ couple: { groom: { name: "An" } } }, [], "vn").title).toBe("");
  });
});

describe("sampleImageValues", () => {
  it("collects the asset paths of every template's sample, derived from the registry", () => {
    const values = sampleImageValues();
    expect(values.has("assets/share.jpg")).toBe(true);
    expect(values.size).toBeGreaterThan(1);
    expect([...values].every((v) => v.startsWith("assets/"))).toBe(true);
  });
});

describe("sampleImageLeftovers", () => {
  it("lists the content paths still holding a sample asset, array rows included", () => {
    const content = {
      share: { image: "assets/share.jpg", title: "x" },
      gallery: [{ image: "https://example.com/a.jpg" }, { image: [...sampleImageValues()].find((v) => v.includes("sample/")) }],
    };
    expect(sampleImageLeftovers(content)).toEqual(["share.image", "gallery.1.image"]);
  });
  it("ignores uploaded files, own URLs and empty content", () => {
    expect(sampleImageLeftovers({ share: { image: { fileId: "f1" } }, gift: { accounts: [{ qr: "https://x.example/q.png" }] } })).toEqual([]);
    expect(sampleImageLeftovers(null)).toEqual([]);
    expect(sampleImageLeftovers({})).toEqual([]);
  });
});
