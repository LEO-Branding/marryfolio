import { closeTestDb, testDb } from "@app/core/test";
import { createGuest, getGuest, getWedding } from "@app/module-wedding";
import { DEMO_JP, DEMO_RSVP_GUESTS, DEMO_VN } from "@app/module-wedding/demo";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { messagesFor } from "@/lib/i18n";
import { pageResponse, renderPublicBySlug, renderPublicByToken } from "./public/invitation-page";
import { BASE_URL, publishedWedding, type PublishedFixture } from "./public/test-fixtures";

// The real actions and the real public pages on a real database; only the session lookup is replaced.
const state = vi.hoisted(() => ({ ctx: undefined as unknown, asSample: false }));
// Sample tokens are unique in the database and may belong to a seeded demo there, so the token is swapped on read.
vi.mock("@app/module-wedding", async (orig) => {
  const real = await orig<typeof import("@app/module-wedding")>();
  const getGuest: typeof real.getGuest = async (...args) => {
    const guest = await real.getGuest(...args);
    return state.asSample ? { ...guest, token: DEMO_VN.tokenOf(DEMO_RSVP_GUESTS.vn) } : guest;
  };
  return { ...real, getGuest };
});
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/server", () => ({ db: {}, env: { BETTER_AUTH_URL: "https://demo.example.test" }, logger: { error: vi.fn(), warn: vi.fn() } }));
vi.mock("@/lib/admin-guard", () => ({ requirePlatformAdmin: vi.fn() }));
vi.mock("@/lib/context", () => ({ getContext: async () => state.ctx }));

import { saveContentAction, saveEventAction } from "../app/(app)/wedding/actions";
import { updateGuestAction } from "../app/(app)/guests/actions";
import { getTemplate } from "@app/invitation-templates";
import { contentToFormValues, schemaToFields } from "./schema-form";
import { eq, schema } from "@app/db";
import { SCHEDULE_PRESETS } from "@app/module-wedding/schedule";
import { saveCategoryAction } from "../app/(app)/budget/actions";
import { applyPresetAction } from "../app/(app)/schedule/actions";
import { DEMO_MARKETS, demoDraft, publicGuest } from "./demo";
import { DemoRefusal } from "./demo-mode";
import { DEMO_MAX_ROWS } from "./demo-rows";

const db = testDb();
const now = new Date("2027-01-01T00:00:00Z");
afterAll(closeTestDb);
beforeEach(() => vi.stubEnv("APP_DEMO_DEPLOYMENT", "1"));
afterEach(() => vi.unstubAllEnvs());

type Content = Record<string, unknown> & { gift?: { accounts?: Record<string, unknown>[] } };

async function signedInWedding(): Promise<PublishedFixture & { content: Content; form: (over: Content) => FormData }> {
  const fixture = await publishedWedding(db);
  state.ctx = { ...fixture.admin, userName: "Demo", userEmail: "member@example.com", tenants: [], isPlatformAdmin: false };
  const content = fixture.wedding.content as Content;
  const fields = schemaToFields(getTemplate("vn-lich-son")!.schema, "vi");
  const form = (over: Content) => {
    const f = new FormData();
    for (const [name, value] of contentToFormValues(fields, { ...content, ...over })) f.append(name, value);
    return f;
  };
  return { ...fixture, content, form };
}
const html = async (slug: string) => {
  const page = await renderPublicBySlug(db, slug, { now, baseUrl: BASE_URL });
  if (page.status !== 200) throw new Error("not live");
  return page.html;
};

describe("the public sample page on a demo", () => {
  it("does not change when a visitor saves the draft, and the draft keeps its gift account", async () => {
    const { admin, wedding, content, form } = await signedInWedding();
    const before = await html(wedding.slug);
    const gift = { ...content.gift, accounts: [{ label: "X", bankName: "Evil Bank", accountNumber: "6666666666", accountName: "EVIL" }] };
    const message = { ...(content.message as object), body: "Lời mời do khách demo viết" };
    expect(await saveContentAction(null, form({ gift, message }))).toMatchObject({ ok: true });
    const draft = (await getWedding(admin))!.content as Content;
    expect((draft.message as { body: string }).body).toBe("Lời mời do khách demo viết");
    expect(draft.gift).toEqual(content.gift);
    expect(JSON.stringify(draft)).not.toContain("6666666666");
    expect(await html(wedding.slug)).toBe(before);
  });

  it("takes no new external link into the draft, but keeps the stored ones", async () => {
    const { admin, wedding, content, form } = await signedInWedding();
    const share = { ...(content.share as object), image: "https://evil.example.test/x.png" };
    expect(await saveContentAction(null, form({ share }))).toEqual({ ok: false, error: messagesFor("vi").errors.demo.links });
    expect((await getWedding(admin))!.content).toEqual(wedding.content);
    expect(demoDraft({ a: "https://kept.example.test/a.png" }, { b: "https://kept.example.test/a.png" })).toEqual({ a: "https://kept.example.test/a.png" });
    for (const link of ["//evil.example.test/x", "\\\\evil.example.test", "javascript:alert(1)", " data:text/html,x", "http:/evil.example.test/x.png", "https:evil.example.test/x.png", "ht\ttp:evil.example.test"]) {
      expect(() => demoDraft({ a: [{ b: link }] }, {}), link).toThrow(DemoRefusal);
    }
    expect(demoDraft({ a: "Ghi chú: 18:30 đón khách" }, {})).toEqual({ a: "Ghi chú: 18:30 đón khách" });
  });

  it("does not take event edits, which would go live without publishing", async () => {
    const { party, wedding } = await signedInWedding();
    const f = new FormData();
    for (const [k, v] of Object.entries({ id: party.id, kind: "vn_tiec_cuoi", startsAt: "2027-05-01T17:00", venueName: "Quán Lạ" })) f.set(k, v);
    expect(await saveEventAction(null, f)).toEqual({ ok: false, error: messagesFor("vi").errors.demo.blocked });
    expect(await html(wedding.slug)).not.toContain("Quán Lạ");
  });

  it("is marked noindex", async () => {
    expect(pageResponse({ status: 200, html: "", headers: {} }).headers.get("x-robots-tag")).toBe("noindex, nofollow");
    vi.stubEnv("APP_DEMO_DEPLOYMENT", "0");
    expect(pageResponse({ status: 200, html: "", headers: {} }).headers.get("x-robots-tag")).toBeNull();
  });
});

describe("a guest's public page on a demo", () => {
  it("never shows text a visitor typed into the guest", async () => {
    const { admin, party } = await signedInWedding();
    const guest = await createGuest(admin, { displayName: "Chữ Lạ", honorific: "ngài", greetingOverride: "Lời Chào Lạ", eventIds: [party.id] });
    const open = async () => {
      const page = await renderPublicByToken(db, guest.token, {
        lang: null,
        status: null,
        now,
        baseUrl: BASE_URL,
        entitlements: { has: async () => true },
      });
      if (page.status !== 200) throw new Error("not live");
      return page.html;
    };
    const shown = await open();
    for (const text of ["Chữ Lạ", "ngài", "Lời Chào Lạ"]) expect(shown).not.toContain(text);
    expect(shown).toContain("Khách demo");
    vi.stubEnv("APP_DEMO_DEPLOYMENT", "0");
    expect(await open()).toContain("Lời Chào Lạ");
  });

  it("shows a seeded guest under the seeded name whatever the row says now", async () => {
    const { guest } = await publishedWedding(db);
    const token = DEMO_VN.tokenOf("nam");
    expect(publicGuest({ ...guest, token, displayName: "Đổi Tên", greetingOverride: "x" }, "f")).toMatchObject({
      displayName: "Nguyễn Văn Nam",
      honorific: "anh",
      greetingOverride: null,
    });
  });
});

describe("the RSVP guest linked from /demo", () => {
  it("exists in both datasets, unanswered and invited to an event that takes answers", () => {
    for (const data of [DEMO_VN, DEMO_JP]) {
      const guest = data.guests.find((g) => g.key === DEMO_RSVP_GUESTS[data.market])!;
      expect(guest.answer).toBeNull();
      expect(data.events.some((e) => e.rsvpEnabled && e.invite(guest))).toBe(true);
      expect(DEMO_MARKETS[data.market].rsvpPath).toBe(`/g/${data.tokenOf(guest.key)}#rsvp`);
      expect(DEMO_MARKETS[data.market].invitationPath).toBe(`/i/${data.slug}`);
    }
  });

  it("cannot be edited, other guests can, as long as they keep their invitations and answers", async () => {
    const { admin, guest, party } = await signedInWedding();
    const update = (over: Record<string, string>) => {
      const f = new FormData();
      for (const [k, v] of Object.entries({ id: guest.id, displayName: "Lan Mới", side: "both", partyCap: "2", ...over })) f.set(k, v);
      return updateGuestAction(null, f);
    };
    const errors = messagesFor("vi").errors.demo;
    expect(await update({})).toEqual({ ok: false, error: errors.keepEvents });
    expect((await getGuest(admin, guest.id)).eventIds).toEqual([party.id]);
    expect(await update({ eventId: party.id })).toMatchObject({ ok: true });
    expect((await getGuest(admin, guest.id)).displayName).toBe("Lan Mới");

    state.asSample = true;
    expect(await update({ eventId: party.id, displayName: "Phá" })).toEqual({ ok: false, error: errors.sampleGuest });
    state.asSample = false;
    expect((await getGuest(admin, guest.id)).displayName).toBe("Lan Mới");
  });
});

describe("adding rows on a demo", () => {
  it("stops at the cap, per kind of row, and only on a demo", async () => {
    const { admin, wedding } = await signedInWedding();
    const add = (name: string) => {
      const f = new FormData();
      f.set("name", name);
      return saveCategoryAction(null, f);
    };
    expect(await add("Đầu tiên")).toMatchObject({ ok: true });
    await db.insert(schema.budgetCategories).values(
      Array.from({ length: DEMO_MAX_ROWS }, (_, i) => ({ tenantId: admin.tenantId, weddingId: wedding.id, name: `c${i}`, sort: i })),
    );
    expect(await add("Quá số")).toEqual({ ok: false, error: messagesFor("vi").errors.demo.full });
    const [row] = await db.select().from(schema.budgetCategories).where(eq(schema.budgetCategories.name, "c0")).limit(1);
    const f = new FormData();
    f.set("id", row!.id);
    f.set("name", "Đổi tên");
    expect((await saveCategoryAction(null, f)) as object).not.toMatchObject({ error: messagesFor("vi").errors.demo.full });
    vi.stubEnv("APP_DEMO_DEPLOYMENT", "0");
    expect(await add("Bình thường")).toMatchObject({ ok: true });
  });

  it("counts the rows a schedule preset is about to add", async () => {
    const { admin, wedding, party } = await signedInWedding();
    const rows = () => db.$count(schema.scheduleItems, eq(schema.scheduleItems.tenantId, admin.tenantId));
    const fill = (n: number) =>
      db.insert(schema.scheduleItems).values(
        Array.from({ length: n }, (_, i) => ({ tenantId: admin.tenantId, weddingId: wedding.id, eventId: null, startsAt: now, title: `s${i}` })),
      );
    const apply = () => {
      const f = new FormData();
      f.set("eventId", party.id);
      return applyPresetAction(null, f);
    };
    // A visitor empties an event by moving its items off it, so the event being empty is no limit.
    await fill(DEMO_MAX_ROWS - 1);
    expect(await apply()).toEqual({ ok: false, error: messagesFor("vi").errors.demo.full });
    expect(await rows()).toBe(DEMO_MAX_ROWS - 1);
    await db.delete(schema.scheduleItems).where(eq(schema.scheduleItems.tenantId, admin.tenantId));
    await fill(100);
    expect(await apply()).toMatchObject({ ok: true });
    expect(await rows()).toBe(100 + SCHEDULE_PRESETS.vn_tiec_cuoi.length);
  });
});
