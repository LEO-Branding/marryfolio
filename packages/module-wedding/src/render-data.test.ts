import { describe, expect, it } from "vitest";
import { UI_RSVP_KEYS, getTemplate } from "@app/invitation-templates";
import type { Guest } from "./guests.js";
import { EVENT_KIND_LABELS, type WeddingEvent } from "./events.js";
import { formatEventDisplay } from "./event-format.js";
import { buildRenderData, type RenderDataInput } from "./render-data.js";
import type { Wedding } from "./weddings.js";

const T0 = new Date("2026-01-01T00:00:00Z");

function wedding(over: Partial<Wedding> = {}): Wedding {
  return {
    id: "w1",
    tenantId: "t1",
    title: "Đám cưới",
    market: "vn",
    defaultLocale: "vi",
    slug: "minh-lan",
    templateId: "vn-lich-son",
    content: null,
    publishedTemplateId: null,
    publishedContent: null,
    publishedAt: null,
    unpublishedAt: null,
    rsvpDeadline: null,
    noindex: true,
    rsvpAskAddress: false,
    currency: "VND",
    createdAt: T0,
    updatedAt: T0,
    ...over,
  };
}

function event(over: Partial<WeddingEvent> = {}): WeddingEvent {
  return {
    id: "e1",
    tenantId: "t1",
    weddingId: "w1",
    kind: "vn_tiec_cuoi",
    title: "",
    startsAt: new Date("2026-02-17T01:30:00Z"),
    doorsAt: null,
    venueName: "Nhà hàng Sen",
    address: "Hà Nội",
    mapUrl: null,
    notes: null,
    sort: 0,
    rsvpEnabled: true,
    familyOnly: false,
    createdAt: T0,
    updatedAt: T0,
    ...over,
  };
}

function guest(over: Partial<Guest> = {}): Guest {
  return {
    id: "g1",
    tenantId: "t1",
    weddingId: "w1",
    displayName: "Nam",
    furigana: null,
    honorific: "anh",
    greetingOverride: null,
    side: "both",
    groupLabel: null,
    partyCap: 2,
    locale: null,
    token: "tok",
    revokedAt: null,
    createdAt: T0,
    updatedAt: T0,
    ...over,
  } as Guest;
}

const ui = (prefix: string) => ({ rsvp: Object.fromEntries(UI_RSVP_KEYS.map((k) => [k, `${prefix}:${k}`])) });

function input(over: Partial<RenderDataInput> = {}): RenderDataInput {
  return {
    wedding: wedding(),
    templateId: "vn-lich-son",
    events: [event()],
    content: { locale: "vi", couple: { groom: { name: "Minh" } } },
    timeZone: "Asia/Ho_Chi_Minh",
    locale: "vi",
    guest: null,
    rsvp: { submitted: false, status: null },
    rsvpAction: null,
    ui: ui("vi"),
    now: new Date("2026-01-10T03:00:00Z"),
    ...over,
  };
}

describe("buildRenderData: events", () => {
  it("VN event on 2026-02-17 08:30 gets the lunar label and 08:30", () => {
    const data = buildRenderData(input());
    const [e] = data.events;
    expect(e!.lunar).toEqual({
      day: "1",
      month: "1",
      yearName: "Bính Ngọ",
      leap: false,
      label: "ngày 1 tháng 1 năm Bính Ngọ (âm lịch)",
    });
    expect(e!.display.time).toBe("08:30");
    expect(e!.rokuyo).toBeNull();
    expect(e).toMatchObject({
      id: "e1",
      kind: "vn_tiec_cuoi",
      kindLabel: "Tiệc cưới",
      // An event without its own title shows its kind's label.
      title: "Tiệc cưới",
      startsAt: "2026-02-17T01:30:00.000Z",
      doorsAt: null,
      venueName: "Nhà hàng Sen",
      address: "Hà Nội",
      mapUrl: "",
      notes: "",
      rsvpEnabled: true,
    });
  });

  it("a JP wedding event gets rokuyo and no lunar date", () => {
    const data = buildRenderData(
      input({
        wedding: wedding({ market: "jp", defaultLocale: "ja", rsvpAskAddress: true }),
        templateId: "jp-yui",
        content: { locale: "ja" },
        events: [event({ kind: "jp_hiroen", title: "披露宴", startsAt: new Date("2027-04-17T03:00:00Z") })],
        timeZone: "Asia/Tokyo",
        locale: "ja",
        ui: ui("ja"),
      }),
    );
    const [e] = data.events;
    expect(e!.lunar).toBeNull();
    expect(e!.rokuyo).toBe("先勝");
    expect(e!.display.startLabel).toBe("開宴");
    expect(e!.kindLabel).toBe("披露宴");
    expect(data.rsvp.askAddress).toBe(true);
    expect(data.baseHref).toBe("/t/jp-yui/");
  });

  it("display strings follow content.locale; ui.rsvp follows the guest/UI locale", () => {
    const data = buildRenderData(input({ locale: "ja", ui: ui("ja") }));
    expect(data.ui.rsvp.submit).toBe("ja:submit");
    expect(data.events[0]!.display.startLabel).toBe("Vào lúc");
    expect(data.events[0]!.kindLabel).toBe("Tiệc cưới");
    expect(data.events[0]!.display.weekday).toBe("Thứ Ba");
  });

  it("a year outside the lunar tables (1900–2100) renders without lunar date or rokuyo instead of throwing", () => {
    const old = buildRenderData(input({ events: [event({ startsAt: new Date("1850-03-01T03:00:00Z") })] }));
    expect(old.events[0]!.lunar).toBeNull();
    expect(old.events[0]!.display.year).toBe("1850");
    const jp = buildRenderData(
      input({
        wedding: wedding({ market: "jp", defaultLocale: "ja" }),
        templateId: "jp-yui",
        content: { locale: "ja" },
        events: [event({ kind: "jp_hiroen", startsAt: new Date("2150-04-17T03:00:00Z") })],
        timeZone: "Asia/Tokyo",
      }),
    );
    expect(jp.events[0]!.rokuyo).toBeNull();
  });

  it("content.locale missing falls back to the wedding's default locale", () => {
    const data = buildRenderData(input({ content: {} }));
    expect(data.events[0]!.display.month).toBe("Tháng 2");
  });
});

describe("buildRenderData: rsvp", () => {
  it("deadline yesterday (tenant time zone) is closed; today is still open", () => {
    const now = new Date("2026-02-01T03:00:00Z");
    expect(buildRenderData(input({ now, wedding: wedding({ rsvpDeadline: "2026-01-31" }) })).rsvp.closed).toBe(true);
    expect(buildRenderData(input({ now, wedding: wedding({ rsvpDeadline: "2026-02-01" }) })).rsvp.closed).toBe(false);
    // 18:00 UTC on 31 Jan is already 1 Feb in Ho Chi Minh City.
    const late = new Date("2026-01-31T18:00:00Z");
    expect(buildRenderData(input({ now: late, wedding: wedding({ rsvpDeadline: "2026-01-31" }) })).rsvp.closed).toBe(true);
  });

  it("deadline and its label; no deadline never closes", () => {
    const withDeadline = buildRenderData(input({ wedding: wedding({ rsvpDeadline: "2026-02-10" }) })).rsvp;
    expect(withDeadline).toMatchObject({ deadline: "2026-02-10", deadlineLabel: "10/02/2026", closed: false });
    const none = buildRenderData(input()).rsvp;
    expect(none).toMatchObject({ deadline: null, deadlineLabel: null, closed: false });
  });

  it("status ok → statusMessage is ui.rsvp.thanks; closed/invalid map likewise; null → null", () => {
    const msg = (status: "ok" | "closed" | "invalid" | null) =>
      buildRenderData(input({ rsvp: { submitted: true, status } })).rsvp.statusMessage;
    expect(msg("ok")).toBe("vi:thanks");
    expect(msg("closed")).toBe("vi:closed");
    expect(msg("invalid")).toBe("vi:invalid");
    expect(msg(null)).toBeNull();
    expect(buildRenderData(input({ rsvp: { submitted: true, status: "ok" } })).rsvp).toMatchObject({
      submitted: true,
      status: "ok",
    });
  });

  it("enabled when any event takes RSVP", () => {
    expect(buildRenderData(input({ events: [event({ rsvpEnabled: false })] })).rsvp.enabled).toBe(false);
    expect(buildRenderData(input()).rsvp.enabled).toBe(true);
  });

  it("a ui.rsvp missing a required key is a programming error", () => {
    expect(() => buildRenderData(input({ ui: { rsvp: { title: "x" } } }))).toThrow(/ui\.rsvp/);
  });
});

describe("buildRenderData: guest and content", () => {
  it("guest greeting via composeGreeting in the invitation language", () => {
    const data = buildRenderData(input({ guest: guest(), locale: "ja", ui: ui("ja") }));
    expect(data.guest).toEqual({ name: "Nam", greeting: "Trân trọng kính mời anh Nam", partyCap: 2 });
    expect(buildRenderData(input()).guest).toBeNull();
  });

  it("drops app-injected keys from the content and passes rsvpAction through", () => {
    const data = buildRenderData(
      input({ content: { locale: "vi", template: "x", events: [], guest: {}, rsvp: {}, ui: {} }, rsvpAction: "/g/tok/rsvp" }),
    );
    expect(data.content).toEqual({ locale: "vi" });
    expect(data.rsvpAction).toBe("/g/tok/rsvp");
    expect(data.baseHref).toBe("/t/vn-lich-son/");
  });
});

describe("buildRenderData: derived share text", () => {
  const sampleShare = (getTemplate("vn-lich-son")!.sample as { share: { title: string; description: string } }).share;
  const named = { groom: { name: "An" }, bride: { name: "Bình" } };
  const share = (content: object) =>
    (buildRenderData(input({ content: { locale: "vi", ...content } })).content as { share?: { title: string; description: string } })
      .share;

  it("sample share text is replaced by the renamed couple and the main event date", () => {
    expect(share({ couple: named, share: sampleShare })).toMatchObject({
      title: "An & Bình báo hỷ",
      description: "Trân trọng kính mời bạn đến dự lễ cưới ngày 17/02/2026",
    });
  });
  it("empty share text is derived too", () => {
    expect(share({ couple: named, share: { title: "", description: "" } })?.title).toBe("An & Bình báo hỷ");
  });
  it("an edited share title is kept while a sample description is derived", () => {
    expect(share({ couple: named, share: { title: "Tiệc của An", description: sampleShare.description } })).toMatchObject({
      title: "Tiệc của An",
      description: expect.stringContaining("17/02/2026"),
    });
  });
  it("a sample description is derived even when a name is missing, and the title is left alone", () => {
    expect(share({ couple: { groom: { name: "An" } }, share: { ...sampleShare } })).toMatchObject({
      title: sampleShare.title,
      description: "Trân trọng kính mời bạn đến dự lễ cưới ngày 17/02/2026",
    });
  });
  it("the stored content is not mutated", () => {
    const content = { locale: "vi", couple: named, share: { ...sampleShare } };
    buildRenderData(input({ content }));
    expect(content.share).toEqual(sampleShare);
  });
});

describe("buildRenderData: secondaryLocale", () => {
  const tz = "Asia/Ho_Chi_Minh";
  const e = () => event({ kind: "vn_tiec_cuoi", startsAt: new Date("2026-12-28T11:00:00Z") });

  it("secondaryLocale ja adds alt with the ja kind label and display", () => {
    const ev = e();
    const [out] = buildRenderData(input({ events: [ev], secondaryLocale: "ja" })).events;
    expect(out!.alt).toEqual({
      locale: "ja",
      kindLabel: EVENT_KIND_LABELS.ja.vn_tiec_cuoi,
      display: formatEventDisplay(ev, "ja", tz),
    });
  });

  it("no secondaryLocale: events carry no alt key", () => {
    expect("alt" in buildRenderData(input({ events: [e()] })).events[0]!).toBe(false);
    expect("alt" in buildRenderData(input({ events: [e()], secondaryLocale: null })).events[0]!).toBe(false);
  });

  it("secondaryLocale equal to the content locale adds no alt", () => {
    const [out] = buildRenderData(input({ events: [e()], secondaryLocale: "vi" })).events;
    expect("alt" in out!).toBe(false);
  });
});
