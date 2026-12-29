import type { Entitlements } from "@app/core";
import { closeTestDb, testDb } from "@app/core/test";
import { createGuest, publish, revokeGuest, saveContent, unpublish, updateWeddingSettings } from "@app/module-wedding";
import { GIFTS_GUEST_QR } from "@app/module-wedding";
import { afterAll, describe, expect, it, vi } from "vitest";
import { messagesFor } from "@/lib/i18n";
import { sharedGiftQrResponse } from "./gift-qr-image";
import { renderPublicBySlug, renderPublicByToken, type PublicPage } from "./invitation-page";
import { BASE_URL, GROOM, publishGiftAccounts, publishedWedding } from "./test-fixtures";

const log = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("@app/shared/logger", () => ({ createLogger: () => log }));

const db = testDb();
afterAll(closeTestDb);

const PRO: Entitlements = { has: async () => true };

const now = new Date("2027-01-01T00:00:00Z");
const bySlug = (slug: string) => renderPublicBySlug(db, slug, { now, baseUrl: BASE_URL });
const byToken = (token: string, over: { lang?: string | null; status?: string | null; entitlements?: Entitlements } = {}) =>
  renderPublicByToken(db, token, { lang: null, status: null, now, baseUrl: BASE_URL, entitlements: PRO, ...over });

function ok(page: PublicPage): { html: string; headers: Record<string, string> } {
  if (page.status !== 200) throw new Error(`expected 200, got ${page.status}`);
  return page;
}

// The template keeps its marker attribute (data-field-content) next to the rendered content.
const OG_IMAGE = /<meta property="og:image"[^>]*\scontent="([^"]*)"/;

const VI = messagesFor("vi").public.rsvp;
const JA = messagesFor("ja").public.rsvp;

describe("renderPublicByToken: Review Focus 1", () => {
  it("unknown, malformed or revoked token → 404", async () => {
    const { admin, guest } = await publishedWedding(db);
    expect(await byToken("A".repeat(43))).toEqual({ status: 404 });
    expect(await byToken("../../etc")).toEqual({ status: 404 });
    await revokeGuest(admin, guest.id);
    expect(await byToken(guest.token)).toEqual({ status: 404 });
  });

  it("unpublished wedding → 404 for both the guest link and the slug, never the draft", async () => {
    const { admin, wedding, guest } = await publishedWedding(db);
    expect((await byToken(guest.token)).status).toBe(200);
    await unpublish(admin);
    expect(await byToken(guest.token)).toEqual({ status: 404 });
    expect(await bySlug(wedding.slug)).toEqual({ status: 404 });
  });

  it("a draft saved after publish stays off the live pages until the next publish", async () => {
    const { admin, wedding, guest } = await publishedWedding(db);
    const draft = wedding.content as { couple: { groom: object } };
    const DRAFT_GROOM = "Tên Nháp Chưa Đăng";
    await saveContent(admin, { ...draft, couple: { ...draft.couple, groom: { ...draft.couple.groom, name: DRAFT_GROOM } } });
    for (const page of [await bySlug(wedding.slug), await byToken(guest.token)]) {
      const { html } = ok(page);
      expect(html).toContain(GROOM);
      expect(html).not.toContain(DRAFT_GROOM);
    }
  });
});

describe("renderPublicByToken: Review Focus 5 and the guest page", () => {
  it("guest locale ja on a vn wedding: RSVP chrome in Japanese, invitation content unchanged", async () => {
    const { guest } = await publishedWedding(db, { guestLocale: "ja" });
    const { html } = ok(await byToken(guest.token));
    expect(html).toContain(JA.submit);
    expect(html).toContain(JA.title);
    expect(html).not.toContain(VI.submit);
    // The invitation itself still reads in Vietnamese.
    expect(html).toContain('<html lang="vi"');
    expect(html).toContain(GROOM);
    expect(html).toContain("Tiệc cưới nhà trai");
    expect(html).toContain("(âm lịch)");
  });

  it("?lang applies only when the guest has no locale of their own", async () => {
    const plain = await publishedWedding(db);
    expect(ok(await byToken(plain.guest.token, { lang: "ja" })).html).toContain(JA.submit);
    expect(ok(await byToken(plain.guest.token, { lang: "xx" })).html).toContain(VI.submit);
    const vi = await publishedWedding(db, { guestLocale: "vi" });
    expect(ok(await byToken(vi.guest.token, { lang: "ja" })).html).toContain(VI.submit);
  });

  it("form posts to the guest's RSVP URL; only invited events; private headers", async () => {
    const { admin, party, family, guest } = await publishedWedding(db);
    const { html, headers } = ok(await byToken(guest.token));
    expect(html).toContain(`action="/g/${guest.token}/rsvp"`);
    expect(html).toContain(`value="${party.id}"`);
    expect(html).not.toContain(family.title);
    expect(headers).toMatchObject({
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex",
    });

    // A guest invited to the family-only event sees it.
    const relative = await createGuest(admin, { displayName: "Cô Ba", eventIds: [family.id] });
    expect(ok(await byToken(relative.token)).html).toContain(family.title);
  });

  it("?lang on the page carries into the form action so the redirect keeps it", async () => {
    const { guest } = await publishedWedding(db);
    expect(ok(await byToken(guest.token, { lang: "ja" })).html).toContain(`action="/g/${guest.token}/rsvp?lang=ja"`);
    expect(ok(await byToken(guest.token, { lang: "xx" })).html).toContain(`action="/g/${guest.token}/rsvp"`);
  });

  it("?rsvp=ok|closed|invalid shows the status message in the guest locale; anything else none", async () => {
    const { guest } = await publishedWedding(db, { guestLocale: "ja" });
    expect(ok(await byToken(guest.token, { status: "ok" })).html).toContain(JA.thanks);
    expect(ok(await byToken(guest.token, { status: "closed" })).html).toContain(JA.closed);
    expect(ok(await byToken(guest.token, { status: "invalid" })).html).toContain(JA.invalid);
    const bogus = ok(await byToken(guest.token, { status: "<script>" })).html;
    expect(bogus).not.toContain('class="rsvp-result"');
    expect(bogus).not.toContain("<script>alert");
  });
});

describe("in-page fragment links stay on the page despite the template <base>", () => {
  it("/i/<slug> cover link points at the page path plus the fragment", async () => {
    const { wedding } = await publishedWedding(db);
    const { html } = ok(await bySlug(wedding.slug));
    expect(html).toContain(`href="/i/${wedding.slug}#thiep"`);
    expect(html).not.toContain('href="#thiep"');
  });

  it("/g/<token> cover link keeps the validated ?lang and ?rsvp (same URL as the no-JS RSVP redirect)", async () => {
    const { guest } = await publishedWedding(db);
    expect(ok(await byToken(guest.token)).html).toContain(`href="/g/${guest.token}#thiep"`);
    expect(ok(await byToken(guest.token, { lang: "ja", status: "ok" })).html).toContain(
      `href="/g/${guest.token}?lang=ja&amp;rsvp=ok#thiep"`,
    );
    expect(ok(await byToken(guest.token, { lang: "<x>", status: "<x>" })).html).toContain(`href="/g/${guest.token}#thiep"`);
  });
});

describe("renderPublicByToken: per-guest gift QR", () => {
  it("the account for the guest's side shows the guest's gift QR; the other account keeps its uploaded image", async () => {
    const { admin, wedding, party } = await publishedWedding(db);
    const { groomQr, brideQr } = await publishGiftAccounts(admin, wedding);
    const bride = await createGuest(admin, { displayName: "Mai", side: "bride", eventIds: [party.id] });
    const { html } = ok(await byToken(bride.token));
    expect(html).toContain(`src="${BASE_URL}/g/${bride.token}/gift-qr"`);
    expect(html).toContain(`src="/api/public/files/${groomQr}"`);
    expect(html).not.toContain(`/api/public/files/${brideQr}`);
  });

  it("the public slug page has no guest, so it keeps every uploaded image", async () => {
    const { admin, wedding } = await publishedWedding(db);
    const { groomQr, brideQr } = await publishGiftAccounts(admin, wedding);
    const { html } = ok(await bySlug(wedding.slug));
    expect(html).not.toContain("/gift-qr");
    expect(html).toContain(`src="/api/public/files/${groomQr}"`);
    expect(html).toContain(`src="/api/public/files/${brideQr}"`);
  });
});

describe("generated VietQR on the shared page", () => {
  const bank = { label: "Tài khoản", bankName: "Vietcombank", accountNumber: "0011001234567", accountName: "TEN THU" };

  async function publishMixed() {
    const fx = await publishedWedding(db);
    await saveContent(fx.admin, {
      ...(fx.wedding.content as Record<string, unknown>),
      gift: { enabled: true, accounts: [{ ...bank, side: "groom" }, { ...bank, side: "bride", qr: { fileId: fx.imageId } }, { ...bank, bankName: "Nowhere Bank" }] },
    });
    await publish(fx.admin);
    return fx;
  }

  it("/i/ shows the generated QR for a qualifying account and keeps an uploaded image", async () => {
    const { wedding, imageId } = await publishMixed();
    const { html } = ok(await bySlug(wedding.slug));
    expect(html).toContain(`src="${BASE_URL}/i/${wedding.slug}/gift-qr/0"`);
    expect(html).toContain(`src="/api/public/files/${imageId}"`);
    expect(html).not.toContain("/gift-qr/1");
    expect(html).not.toContain("/gift-qr/2");
  });

  it("an account still holding the template's sample placeholder gets the generated QR on /i/", async () => {
    const fx = await publishedWedding(db);
    await saveContent(fx.admin, {
      ...(fx.wedding.content as Record<string, unknown>),
      gift: { enabled: true, accounts: [{ ...bank, qr: "assets/sample/qr-mau.svg" }] },
    });
    await publish(fx.admin);
    const { html } = ok(await bySlug(fx.wedding.slug));
    expect(html).toContain(`src="${BASE_URL}/i/${fx.wedding.slug}/gift-qr/0"`);
    expect(html).not.toContain("qr-mau.svg\" alt=\"\"");
    expect((await sharedGiftQrResponse(db, fx.wedding.slug, "0")).status).toBe(200);
  });

  it("/g/ is unchanged: the guest's own QR for their side, never the shared route", async () => {
    const { admin, wedding, party } = await publishMixed();
    const groom = await createGuest(admin, { displayName: "Nam", side: "groom", eventIds: [party.id] });
    const { html } = ok(await byToken(groom.token));
    expect(html).toContain(`src="${BASE_URL}/g/${groom.token}/gift-qr"`);
    expect(html).not.toContain(`/i/${wedding.slug}/gift-qr`);
  });
});

describe("renderPublicByToken: the per-guest QR needs gifts.guestQr", () => {
  const bank = { label: "Tài khoản", bankName: "Vietcombank", accountName: "TEN THU" };

  /** One account without an uploaded QR image (groom), one with (bride). */
  async function published() {
    const fx = await publishedWedding(db);
    await saveContent(fx.admin, {
      ...(fx.wedding.content as Record<string, unknown>),
      gift: {
        enabled: true,
        accounts: [
          { ...bank, accountNumber: "0011001234567", side: "groom" },
          { ...bank, accountNumber: "0011007654321", side: "bride", qr: { fileId: fx.imageId } },
        ],
      },
    });
    await publish(fx.admin);
    return fx;
  }

  const open = async (token: string, entitlements: Entitlements) => ok(await byToken(token, { entitlements })).html;

  function expectInvitation(html: string, token: string) {
    expect(html).toContain(`action="/g/${token}/rsvp"`);
    expect(html).toContain("Lan");
  }

  function expectSharedQr(html: string, token: string, slug: string, imageId: string) {
    expect(html).toContain(`src="${BASE_URL}/i/${slug}/gift-qr/0"`);
    expect(html).toContain(`src="/api/public/files/${imageId}"`);
    expect(html).not.toContain(`/g/${token}/gift-qr`);
    expect(html).not.toContain("MUNGCUOI");
  }

  it("with the feature shows the guest's own QR, asked for the wedding's tenant", async () => {
    const { admin, guest } = await published();
    const has = vi.fn<Entitlements["has"]>(async () => true);
    const html = await open(guest.token, { has });
    expect(html).toContain(`src="${BASE_URL}/g/${guest.token}/gift-qr"`);
    expectInvitation(html, guest.token);
    expect(has).toHaveBeenCalledWith({ db, tenantId: admin.tenantId }, GIFTS_GUEST_QR);
  });

  it("without the feature stays up with the shared QR and the uploaded image", async () => {
    const { wedding, guest, imageId } = await published();
    const html = await open(guest.token, { has: async () => false });
    expectSharedQr(html, guest.token, wedding.slug, imageId);
    expectInvitation(html, guest.token);
  });

  it("when the plan lookup fails stays up with the shared QR and logs one error, without token or name", async () => {
    const { admin, wedding, guest, imageId } = await published();
    log.error.mockClear();
    const html = await open(guest.token, { has: async () => Promise.reject(new Error("plan db down")) });
    expectSharedQr(html, guest.token, wedding.slug, imageId);
    expectInvitation(html, guest.token);
    expect(log.error).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(log.error.mock.calls);
    expect(logged).toContain("plan db down");
    expect(logged).toContain(admin.tenantId);
    expect(logged).not.toContain(guest.token);
    expect(logged).not.toContain("Lan");
  });

  it("asks the provider nothing for an unknown token", async () => {
    const has = vi.fn<Entitlements["has"]>(async () => true);
    expect(await byToken("A".repeat(43), { entitlements: { has } })).toEqual({ status: 404 });
    expect(has).not.toHaveBeenCalled();
  });
});

describe("renderPublicBySlug", () => {
  it("published page: no RSVP form, no family-only event, noindex and no-referrer headers", async () => {
    const { wedding, family } = await publishedWedding(db);
    const { html, headers } = ok(await bySlug(wedding.slug));
    expect(html).not.toContain("<form");
    expect(html).toContain(GROOM);
    expect(html).toContain("Tiệc cưới nhà trai");
    expect(html).not.toContain(family.title);
    expect(headers["X-Robots-Tag"]).toBe("noindex");
    expect(headers["Referrer-Policy"]).toBe("no-referrer");
    expect(headers["Content-Type"]).toBe("text/html; charset=utf-8");
  });

  it("og:image is absolute on BETTER_AUTH_URL; the body keeps relative public file URLs", async () => {
    const { wedding, imageId, guest } = await publishedWedding(db);
    const { html } = ok(await bySlug(wedding.slug));
    const og = OG_IMAGE.exec(html)?.[1];
    expect(og).toBe(`${BASE_URL}/api/public/files/${imageId}`);
    expect(og!.startsWith(BASE_URL)).toBe(true);
    expect(html).toContain('<base href="/t/vn-lich-son/">');
    const guestOg = OG_IMAGE.exec(ok(await byToken(guest.token)).html)?.[1];
    expect(guestOg).toBe(`${BASE_URL}/api/public/files/${imageId}`);
  });

  it("noindex off → no X-Robots-Tag and no robots meta; unknown or malformed slug → 404", async () => {
    const { admin, wedding } = await publishedWedding(db);
    const ROBOTS_META = /<meta[^>]+name=["']?robots/i;
    const before = ok(await bySlug(wedding.slug));
    expect(before.headers["X-Robots-Tag"]).toBe("noindex");
    expect(before.html).not.toMatch(ROBOTS_META);
    await updateWeddingSettings(admin, { noindex: false });
    const after = ok(await bySlug(wedding.slug));
    expect(after.headers["X-Robots-Tag"]).toBeUndefined();
    expect(after.html).not.toMatch(ROBOTS_META);
    expect(await bySlug("no-such-wedding-xyz")).toEqual({ status: 404 });
    expect(await bySlug("Bad Slug!")).toEqual({ status: 404 });
  });
});
