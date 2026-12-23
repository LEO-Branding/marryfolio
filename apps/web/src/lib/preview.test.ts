import { describe, expect, it } from "vitest";
import { getTemplate } from "@app/invitation-templates";
import { seedDraft, type Wedding, type WeddingEvent } from "@app/module-wedding";
import { renderPreview } from "./preview";

const T0 = new Date("2026-01-01T00:00:00Z");

function wedding(over: Partial<Wedding>): Wedding {
  return {
    id: "w1",
    tenantId: "t1",
    title: "Đám cưới",
    market: "vn",
    defaultLocale: "vi",
    slug: "minh-lan",
    templateId: null,
    content: null,
    publishedTemplateId: null,
    publishedContent: null,
    publishedAt: null,
    unpublishedAt: null,
    rsvpDeadline: "2026-12-10",
    noindex: true,
    rsvpAskAddress: false,
    currency: "VND",
    createdAt: T0,
    updatedAt: T0,
    ...over,
  };
}

const event: WeddingEvent = {
  id: "e1",
  tenantId: "t1",
  weddingId: "w1",
  kind: "vn_tiec_cuoi",
  title: "Tiệc cưới nhà trai",
  startsAt: new Date("2026-02-17T01:30:00Z"),
  doorsAt: null,
  venueName: "Nhà hàng Sen Hồng",
  address: "Hà Nội",
  mapUrl: null,
  notes: null,
  sort: 0,
  rsvpEnabled: true,
  familyOnly: false,
  createdAt: T0,
  updatedAt: T0,
};

const base = { events: [event], timeZone: "Asia/Ho_Chi_Minh", locale: "vi" as const, now: new Date("2026-01-10T00:00:00Z") };

describe("renderPreview", () => {
  it("404 without a chosen template, a known template or a draft", () => {
    expect(renderPreview({ ...base, wedding: wedding({}) }).status).toBe(404);
    expect(renderPreview({ ...base, wedding: wedding({ templateId: "vn-lich-son" }) }).status).toBe(404);
    expect(renderPreview({ ...base, wedding: wedding({ templateId: "gone", content: {} }) }).status).toBe(404);
  });

  it("renders the draft: couple, event, lunar date, private image URLs, no RSVP form, template base", () => {
    const tpl = getTemplate("vn-lich-son")!;
    const draft = seedDraft(null, tpl, "vi") as Record<string, unknown> & { couple: { groom: object } };
    const content = {
      ...draft,
      couple: { ...draft.couple, groom: { name: "Khoa Thử", fullName: "Trần Khoa Thử" } },
      share: { title: "Báo hỷ", description: "Thiệp", image: { fileId: "f-1" } },
    };
    const out = renderPreview({ ...base, wedding: wedding({ templateId: "vn-lich-son", content }) });
    if (out.status !== 200) throw new Error("expected 200");
    expect(out.html).toContain("Khoa Thử");
    expect(out.html).toContain("Nhà hàng Sen Hồng");
    expect(out.html).toContain("ngày 1 tháng 1 năm Bính Ngọ (âm lịch)");
    expect(out.html).toContain('<base href="/t/vn-lich-son/">');
    expect(out.html).toContain('class="cover-open" href="/wedding/preview#thiep"');
    expect(out.html).toContain('content="/api/files/f-1?inline=1"');
    expect(out.html).not.toContain('data-action="rsvp"');
  });
});
