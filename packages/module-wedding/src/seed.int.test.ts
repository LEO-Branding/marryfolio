import { formatAmLich, rokuyo, toLunar } from "@app/calendar";
import { and, eq, inArray, schema, sql, type Db } from "@app/db";
import { closeTestDb, makeTenantCtx, testDb } from "@app/core/test";
import { afterAll, describe, expect, it, vi } from "vitest";
import { getBudget } from "./budget/index.js";
import { DEMO_JP, DEMO_SEED_LOCK_KEY, DEMO_VN } from "./demo/index.js";
import { suggestGuestByPayer } from "./gifts/payer-match.js";
import { findGuestByToken, listGuests } from "./guests.js";
import { weddingModules } from "./module.js";
import { findGuestInvitation, findPublishedBySlug } from "./public.js";
import { groupScheduleByDay, listScheduleItems } from "./schedule/index.js";
import { sampleLeftovers } from "./sample-text.js";
import { demoGuestToken, seedDemo } from "./seed.js";
import { GUEST_TOKEN_RE } from "./token.js";
import { giftQrPayload, pickGiftAccount, type GiftAccount } from "./vietqr.js";
import { policy, weddingCtx } from "./test-support.js";
import type { TenantContext } from "@app/core";

const db = testDb();
afterAll(closeTestDb);

const ROLLBACK = new Error("rollback");
const SLUGS = [DEMO_VN.slug, DEMO_JP.slug];
const TOKENS = [...DEMO_VN.guests.map((g) => DEMO_VN.tokenOf(g.key)), ...DEMO_JP.guests.map((g) => DEMO_JP.tokenOf(g.key))];

// Slugs and tokens are global, so a demo tenant already seeded in this database would collide. Every test runs in
// one transaction that first clears whoever holds the demo slugs and always rolls back, so tests are independent of
// each other and of what the database holds, and nothing they delete or insert survives.
async function inRollback(fn: (tx: Db) => Promise<void>): Promise<void> {
  await expect(
    db.transaction(async (tx) => {
      // Same lock as the jobs package's demo purge (run in parallel by turbo): without it the two deadlock on gift_entries.
      await tx.execute(sql`select pg_advisory_xact_lock(${String(DEMO_SEED_LOCK_KEY)}::bigint)`);
      const holders = await tx
        .select({ tenantId: schema.weddings.tenantId })
        .from(schema.weddings)
        .where(inArray(schema.weddings.slug, SLUGS));
      for (const { tenantId } of holders) {
        // Guests cascade their answers and invitations; the wedding has no cascade onto its other rows, and
        // rows that point at others (gift entries -> batches, budget items -> categories) go first.
        await tx.delete(schema.giftEntries).where(eq(schema.giftEntries.tenantId, tenantId));
        await tx.delete(schema.giftImportBatches).where(eq(schema.giftImportBatches.tenantId, tenantId));
        await tx.delete(schema.guests).where(eq(schema.guests.tenantId, tenantId));
        await tx.delete(schema.scheduleItems).where(eq(schema.scheduleItems.tenantId, tenantId));
        await tx.delete(schema.budgetItems).where(eq(schema.budgetItems.tenantId, tenantId));
        await tx.delete(schema.budgetCategories).where(eq(schema.budgetCategories.tenantId, tenantId));
        await tx.delete(schema.weddingEvents).where(eq(schema.weddingEvents.tenantId, tenantId));
        await tx.delete(schema.weddings).where(eq(schema.weddings.tenantId, tenantId));
      }
      await tx.delete(schema.guests).where(inArray(schema.guests.token, TOKENS));
      await fn(tx as unknown as Db);
      throw ROLLBACK;
    }),
  ).rejects.toBe(ROLLBACK);
}

const tenantIn = async (tx: Db, timezone?: string): Promise<TenantContext> => ({
  ...(await makeTenantCtx(tx, policy, "admin")),
  db: tx,
  ...(timezone ? { timezone } : {}),
});

const guestRows = (tx: Db, ctx: TenantContext) =>
  tx.select().from(schema.guests).where(eq(schema.guests.tenantId, ctx.tenantId));

describe("seedDemo", () => {
  it("uses 43-char base64url tokens, distinct per market", () => {
    expect(TOKENS).toHaveLength(DEMO_VN.guests.length + DEMO_JP.guests.length);
    expect(new Set(TOKENS).size).toBe(TOKENS.length);
    for (const token of TOKENS) expect(token).toMatch(GUEST_TOKEN_RE);
    expect(demoGuestToken("vn", "nam")).toBe(DEMO_VN.tokenOf("nam"));
    expect(demoGuestToken("jp", "yamada")).toBe(DEMO_JP.tokenOf("yamada"));
  });

  it("VN: builds the published wedding with 4 events, run-of-show, 7 budget rows and 24 guests", async () => {
    await inRollback(async (tx) => {
      const ctx = await tenantIn(tx);
      await seedDemo(ctx);

      const published = await findPublishedBySlug(tx, "minhkhoa-thuha");
      expect(published?.wedding).toMatchObject({ market: "vn", publishedTemplateId: "vn-lich-son", currency: "VND" });
      expect(published?.wedding.title).toBe("Khoa & Hà");
      const events = await tx
        .select()
        .from(schema.weddingEvents)
        .where(eq(schema.weddingEvents.tenantId, ctx.tenantId))
        .orderBy(schema.weddingEvents.sort);
      expect(events.map((e) => e.kind)).toEqual(["vn_an_hoi", "vn_vu_quy", "vn_thanh_hon", "vn_tiec_cuoi"]);
      expect(new Set(events.map((e) => e.sort)).size).toBe(4);

      const items = await listScheduleItems(ctx);
      // DEMO-PLAN run-of-show lengths, in event order.
      expect(events.map((e) => items.filter((i) => i.eventId === e.id).length)).toEqual([5, 3, 4, 5]);
      expect(items).toHaveLength(17);
      expect(items.every((i) => i.endsAt === null)).toBe(true);

      const budget = await getBudget(ctx);
      const rows = budget.categories.flatMap((c) => c.items.map((i) => ({ title: i.title, i })));
      expect(rows).toHaveLength(7);
      const byTitle = (t: string) => rows.find((r) => r.title === t)!.i;
      expect(byTitle("35 mâm x 3,800,000")).toMatchObject({ estimateAmount: 133_000_000, actualAmount: null, paidAmount: 40_000_000 });
      expect(byTitle("Nhẫn vàng 18K")).toMatchObject({ estimateAmount: 15_000_000, actualAmount: 14_200_000, paidAmount: 14_200_000 });

      expect(await guestRows(tx, ctx)).toHaveLength(24);
      const answersOf = (eventId: string) =>
        tx.select().from(schema.rsvpEventAnswers).where(eq(schema.rsvpEventAnswers.eventId, eventId));
      const banquet = events.find((e) => e.kind === "vn_tiec_cuoi")!;
      const banquetAnswers = await answersOf(banquet.id);
      expect(banquetAnswers.filter((a) => a.attending).reduce((n, r) => n + r.adults, 0)).toBe(38);
      // The three family events take no RSVP, so they hold no answers.
      for (const e of events.filter((x) => x.id !== banquet.id)) expect(await answersOf(e.id)).toEqual([]);
      const quan = (await findGuestByToken(tx, DEMO_VN.tokenOf("quan")))!.guest;
      expect(banquetAnswers.find((a) => a.guestId === quan.id)).toMatchObject({ attending: false, adults: 0, children: 0 });
      expect(banquetAnswers.every((a) => a.children === 0)).toBe(true);
    });
  });

  it("VN: Hana is unanswered, Nam answers with the message, and 6 relatives are invited to the Lễ Thành Hôn", async () => {
    await inRollback(async (tx) => {
      const ctx = await tenantIn(tx);
      await seedDemo(ctx);

      const hana = await findGuestInvitation(tx, DEMO_VN.tokenOf("hana"));
      expect(hana?.guest.displayName).toBe("Hana Sato");
      expect(hana?.guest.locale).toBe("ja");
      expect(hana?.submitted).toBe(false);
      const nam = await findGuestInvitation(tx, DEMO_VN.tokenOf("nam"));
      expect(nam?.submitted).toBe(true);
      const [namResponse] = await tx
        .select()
        .from(schema.rsvpResponses)
        .where(eq(schema.rsvpResponses.guestId, nam!.guest.id));
      expect(namResponse?.message).toBe("Chúc hai bạn trăm năm hạnh phúc!");
      const responses = await tx
        .select()
        .from(schema.rsvpResponses)
        .where(eq(schema.rsvpResponses.tenantId, ctx.tenantId));
      expect(responses.filter((r) => r.message !== null)).toHaveLength(1);

      const [thanhHon] = await tx
        .select()
        .from(schema.weddingEvents)
        .where(and(eq(schema.weddingEvents.tenantId, ctx.tenantId), eq(schema.weddingEvents.kind, "vn_thanh_hon")));
      const invited = await tx
        .select({ name: schema.guests.displayName, group: schema.guests.groupLabel })
        .from(schema.guestEvents)
        .innerJoin(schema.guests, eq(schema.guests.id, schema.guestEvents.guestId))
        .where(eq(schema.guestEvents.eventId, thanhHon!.id));
      expect(invited).toHaveLength(6);
      expect(invited.every((g) => g.group?.startsWith("Họ hàng"))).toBe(true);
      // The family-only events are not RSVP-enabled, so nobody answers them.
      const answers = await tx
        .select()
        .from(schema.rsvpEventAnswers)
        .where(eq(schema.rsvpEventAnswers.eventId, thanhHon!.id));
      expect(answers).toEqual([]);
      for (const g of DEMO_VN.guests) {
        expect((await findGuestByToken(tx, DEMO_VN.tokenOf(g.key)))?.guest.tenantId).toBe(ctx.tenantId);
      }
    });
  });

  it("VN: the run-of-show spans three days with their computed lunar dates", async () => {
    await inRollback(async (tx) => {
      const ctx = await tenantIn(tx);
      await seedDemo(ctx);
      const days = groupScheduleByDay(await listScheduleItems(ctx), {
        timeZone: ctx.timezone,
        market: "vn",
        locale: "vi",
      });
      expect(days.map((d) => d.date)).toEqual(["2026-12-05", "2026-12-19", "2026-12-20"]);
      expect(days.map((d) => d.lunarLabel)).toEqual([
        formatAmLich(toLunar(2026, 12, 5, 7)),
        formatAmLich(toLunar(2026, 12, 19, 7)),
        formatAmLich(toLunar(2026, 12, 20, 7)),
      ]);
      expect(days.map((d) => d.lunarLabel)).toEqual(["ngày 27 tháng 10 năm Bính Ngọ", "ngày 11 tháng 11 năm Bính Ngọ", "ngày 12 tháng 11 năm Bính Ngọ"]);
    });
  });

  it("with a clock, the published wedding, its texts and its gifts all move ahead together", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-11-10T03:00:00Z") });
    try {
      await inRollback(async (tx) => {
        const now = new Date();
        const vn = await tenantIn(tx);
        const jp = await tenantIn(tx, "Asia/Tokyo");
        for (const ctx of [vn, jp]) for (const m of weddingModules) await m.seedDemo?.(ctx, { now });

        const vnDays = groupScheduleByDay(await listScheduleItems(vn), { timeZone: vn.timezone, market: "vn", locale: "vi" });
        expect(vnDays.map((d) => d.date)).toEqual(["2027-12-25", "2028-01-08", "2028-01-09"]);
        expect(vnDays[1]!.lunarLabel).toBe(formatAmLich(toLunar(2028, 1, 8, 7)));
        const share = async (slug: string) => {
          const content = (await findPublishedBySlug(tx, slug))!.wedding.publishedContent as { share: { description: string }; letter?: object };
          expect(JSON.stringify(content)).not.toMatch(/2026|2027年4月|令和九年二月|春暖/);
          return content.share.description;
        };
        expect(await share("minhkhoa-thuha")).toContain("2028");
        expect(await share("kenta-misaki")).toContain("2028年1月8日");

        for (const ctx of [vn, jp]) {
          const gifts = await tx.select().from(schema.giftEntries).where(eq(schema.giftEntries.tenantId, ctx.tenantId));
          expect(gifts.length).toBeGreaterThan(3);
          // Nobody has received a gift on a day that has not come yet.
          for (const g of gifts) expect(g.receivedOn! <= "2027-11-10", String(g.receivedOn)).toBe(true);
          expect(new Set(gifts.map((g) => g.receivedOn)).size).toBe(ctx === jp ? 3 : 1);
        }
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("JP: builds the Japanese wedding with its own events, 26 guests and furigana", async () => {
    await inRollback(async (tx) => {
      const ctx = await tenantIn(tx, "Asia/Tokyo");
      await seedDemo(ctx);

      const published = await findPublishedBySlug(tx, "kenta-misaki");
      expect(published?.wedding).toMatchObject({ market: "jp", publishedTemplateId: "jp-yui", currency: "JPY" });
      const events = await tx
        .select()
        .from(schema.weddingEvents)
        .where(eq(schema.weddingEvents.tenantId, ctx.tenantId));
      expect(events).toHaveLength(4);
      expect(events.find((e) => e.title === "顔合わせ食事会")?.kind).toBe("other");
      expect(events.find((e) => e.kind === "jp_nijikai")?.notes).toContain("会費制");

      const guests = await guestRows(tx, ctx);
      expect(guests).toHaveLength(26);
      expect(guests.find((g) => g.displayName === "渡辺 彩")?.furigana).toBe("わたなべ あや");

      const yamada = await findGuestByToken(tx, DEMO_JP.tokenOf("yamada"));
      const [response] = await tx
        .select()
        .from(schema.rsvpResponses)
        .where(eq(schema.rsvpResponses.guestId, yamada!.guest.id));
      expect(response).toMatchObject({
        furigana: "やまだ たろう",
        postalCode: "150-0001",
        address: "東京都渋谷区神宮前1-2-3",
      });
      const [other] = await tx
        .select()
        .from(schema.rsvpResponses)
        .where(eq(schema.rsvpResponses.guestId, (await findGuestByToken(tx, DEMO_JP.tokenOf("suzuki")))!.guest.id));
      expect(other?.address).toBeNull();
    });
  });

  it("JP: 挙式 and 披露宴 carry the same answers, 二次会 and the other events none", async () => {
    await inRollback(async (tx) => {
      const ctx = await tenantIn(tx, "Asia/Tokyo");
      await seedDemo(ctx);
      const events = await tx
        .select()
        .from(schema.weddingEvents)
        .where(eq(schema.weddingEvents.tenantId, ctx.tenantId))
        .orderBy(schema.weddingEvents.sort);
      const items = await listScheduleItems(ctx);
      // DEMO-PLAN run-of-show lengths, in event order.
      expect(events.map((e) => items.filter((i) => i.eventId === e.id).length)).toEqual([4, 4, 6, 3]);

      const answersOf = (kind: string) =>
        tx
          .select()
          .from(schema.rsvpEventAnswers)
          .where(eq(schema.rsvpEventAnswers.eventId, events.find((e) => e.kind === kind)!.id));
      const kyoshiki = await answersOf("jp_kyoshiki");
      const hiroen = await answersOf("jp_hiroen");
      const shape = (rows: typeof kyoshiki) =>
        rows.map((r) => [r.guestId, r.attending, r.adults, r.children] as const).sort((a, b) => a[0].localeCompare(b[0]));
      const answered = DEMO_JP.guests.filter((g) => g.answer !== null);
      expect(kyoshiki).toHaveLength(answered.length);
      expect(shape(hiroen)).toEqual(shape(kyoshiki));
      expect(await answersOf("jp_nijikai")).toEqual([]);
      expect(await answersOf("other")).toEqual([]);

      const guestId = async (key: string) => (await findGuestByToken(tx, DEMO_JP.tokenOf(key)))!.guest.id;
      for (const row of kyoshiki) expect(row.children).toBe(0);
      const declined = kyoshiki.filter((r) => !r.attending);
      expect(declined).toHaveLength(DEMO_JP.guests.filter((g) => g.answer === "no").length);
      for (const r of declined) expect(r.adults).toBe(0);
      expect(declined.map((r) => r.guestId)).toContain(await guestId("ogawa"));
      const kobayashi = await guestId("kobayashi");
      expect(kyoshiki.find((r) => r.guestId === kobayashi)).toMatchObject({ attending: true, adults: 3 });
    });
  });

  it("JP: the run-of-show days carry their computed 六曜", async () => {
    await inRollback(async (tx) => {
      const ctx = await tenantIn(tx, "Asia/Tokyo");
      await seedDemo(ctx);
      const days = groupScheduleByDay(await listScheduleItems(ctx), {
        timeZone: "Asia/Tokyo",
        market: "jp",
        locale: "ja",
      });
      expect(days.map((d) => d.date)).toEqual(["2026-11-08", "2027-04-17"]);
      expect(days.map((d) => d.rokuyo)).toEqual([rokuyo(2026, 11, 8), rokuyo(2027, 4, 17)]);
      expect(days.map((d) => d.rokuyo)).toEqual(["先勝", "先勝"]);
    });
  });

  it("seeds a VN and a JP tenant in one database and leaves a third VN tenant without a wedding", async () => {
    await inRollback(async (tx) => {
      const vn = await tenantIn(tx);
      const jp = await tenantIn(tx, "Asia/Tokyo");
      const third = await tenantIn(tx);
      await seedDemo(vn);
      await seedDemo(jp);
      await seedDemo(third);
      const slugOf = async (c: TenantContext) =>
        (await tx.select().from(schema.weddings).where(eq(schema.weddings.tenantId, c.tenantId))).map((w) => w.slug);
      expect(await slugOf(vn)).toEqual(["minhkhoa-thuha"]);
      expect(await slugOf(jp)).toEqual(["kenta-misaki"]);
      expect(await slugOf(third)).toEqual([]);
    });
  });

  it("is idempotent", async () => {
    await inRollback(async (tx) => {
      const ctx = await tenantIn(tx);
      await seedDemo(ctx);
      const count = async () => ({
        guests: (await guestRows(tx, ctx)).length,
        guestEvents: (await tx.select().from(schema.guestEvents).where(eq(schema.guestEvents.tenantId, ctx.tenantId))).length,
        answers: (await tx.select().from(schema.rsvpEventAnswers).where(eq(schema.rsvpEventAnswers.tenantId, ctx.tenantId))).length,
        items: (await listScheduleItems(ctx)).length,
        budget: (await getBudget(ctx)).categories.reduce((n, c) => n + c.items.length, 0),
      });
      const before = await count();
      await seedDemo(ctx);
      expect(await count()).toEqual(before);
    });
  });

  it("runs under every module's seedDemo, with the gift seed finding all its guests", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await inRollback(async (tx) => {
        const vn = await tenantIn(tx);
        const jp = await tenantIn(tx, "Asia/Tokyo");
        // The same loop as the seed-demo job: weddingModules order, so gifts runs after the wedding seed.
        for (const ctx of [vn, jp]) for (const m of weddingModules) await m.seedDemo?.(ctx);

        for (const ctx of [vn, jp]) {
          for (const g of await listGuests(ctx)) expect(g.inviteCode).toMatch(/^[2-9A-HJKMNP-TV-Z]{5}$/);
        }
        const codeOf = async (ctx: TenantContext, name: string) =>
          (await listGuests(ctx)).find((g) => g.displayName === name)?.inviteCode;
        expect(await codeOf(vn, "Nguyễn Văn Nam")).toBe("K7M4Q");
        expect(await codeOf(jp, "山田 太郎")).toBe("M3QH7");

        const gifts = (ctx: TenantContext) =>
          tx.select().from(schema.giftEntries).where(eq(schema.giftEntries.tenantId, ctx.tenantId));
        const vnGifts = await gifts(vn);
        expect(vnGifts.filter((e) => e.source === "manual")).toHaveLength(4);
        const jpGifts = await gifts(jp);
        expect(jpGifts.filter((e) => e.source === "manual")).toHaveLength(6);
        const review = jpGifts.filter((e) => e.status === "needs_review");
        expect(review).toHaveLength(1);
        // The suggestion is computed in the review queue, not stored: recompute it from the entry's payer name.
        const guests = (await listGuests(jp)).map((g) => ({ id: g.id, displayName: g.displayName, furigana: g.furigana }));
        const watanabe = guests.find((g) => g.displayName === "渡辺 彩")!;
        expect(suggestGuestByPayer(review[0]!.payerName, guests)).toBe(watanabe.id);
      });
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it("rolls back a seed that fails midway, leaving no half-built wedding", async () => {
    await inRollback(async (tx) => {
      const first = await tenantIn(tx);
      await seedDemo(first);
      // Free the slug but keep the tokens, so the second seed fails at its first guest, after its wedding and events exist.
      await tx
        .update(schema.weddings)
        .set({ slug: "demo-moved" })
        .where(eq(schema.weddings.tenantId, first.tenantId));
      const second = await tenantIn(tx);
      await expect(seedDemo(second)).rejects.toThrow();
      const weddings = await tx.select().from(schema.weddings).where(eq(schema.weddings.tenantId, second.tenantId));
      const events = await tx.select().from(schema.weddingEvents).where(eq(schema.weddingEvents.tenantId, second.tenantId));
      expect([weddings, events]).toEqual([[], []]);
    });
  });

  it("logs why it seeds nothing when another tenant holds the slug", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await inRollback(async (tx) => {
        await seedDemo(await tenantIn(tx));
        log.mockClear();
        await seedDemo(await tenantIn(tx));
        expect(log).toHaveBeenCalledTimes(1);
        expect(log.mock.calls[0]![0]).toBe(
          "seed-demo: demo wedding minhkhoa-thuha already exists in another tenant; this tenant gets no demo wedding",
        );
      });
    } finally {
      log.mockRestore();
    }
  });

  it("logs why it seeds nothing when the tenant already has a wedding", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const { admin } = await weddingCtx(db);
      await seedDemo(admin);
      expect(log).toHaveBeenCalledTimes(1);
      expect(String(log.mock.calls[0]![0])).toContain("this tenant already has a wedding");
    } finally {
      log.mockRestore();
    }
  });

  it("leaves a tenant that already has a wedding untouched", async () => {
    const { admin, wedding } = await weddingCtx(db);
    await seedDemo(admin);
    const rows = await db.select().from(schema.guests).where(eq(schema.guests.tenantId, admin.tenantId));
    expect(rows).toEqual([]);
    expect(SLUGS).not.toContain(wedding.slug);
  });

  // A visitor trying the live demo would read the editor's "sample text left" warning as a bug.
  it.each([
    ["VN", undefined, DEMO_VN.slug],
    ["JP", "Asia/Tokyo", DEMO_JP.slug],
  ])("%s: the seeded draft and published content have no sample leftovers", async (_market, timezone, slug) => {
    await inRollback(async (tx) => {
      const ctx = await tenantIn(tx, timezone);
      await seedDemo(ctx);
      const [row] = await tx.select().from(schema.weddings).where(eq(schema.weddings.slug, slug));
      expect(sampleLeftovers(row!.content)).toEqual([]);
      expect(sampleLeftovers(row!.publishedContent)).toEqual([]);
      expect(row!.publishedContent).toEqual(row!.content);
    });
  });

  describe("demo gift account from the environment", () => {
    const demoGift = {
      APP_DEMO_DEPLOYMENT: "1",
      DEMO_GIFT_BANK_NAME: "Vietcombank",
      DEMO_GIFT_BANK_BIN: "970436",
      DEMO_GIFT_ACCOUNT_NUMBER: "0000000000",
      DEMO_GIFT_ACCOUNT_NAME: "NGUYEN VAN A",
    };
    const accountsOf = async (tx: Db, slug: string) => {
      const [row] = await tx.select().from(schema.weddings).where(eq(schema.weddings.slug, slug));
      const pick = (c: unknown) => (c as { gift?: { accounts?: GiftAccount[] } }).gift?.accounts ?? [];
      return { draft: pick(row!.content), published: pick(row!.publishedContent), row: row! };
    };

    it("VN: replaces the sample accounts with the configured one, so every guest QR resolves to it", async () => {
      await inRollback(async (tx) => {
        await seedDemo(await tenantIn(tx), { env: demoGift });
        const { draft, published, row } = await accountsOf(tx, DEMO_VN.slug);
        // The per-guest QR needs gift.enabled and an invite code, not only an account.
        const qr = giftQrPayload({ content: row.publishedContent, guest: { inviteCode: "K7M4Q", side: "groom" } });
        expect(qr).toContain("970436");
        expect(qr).toContain("MUNGCUOI K7M4Q");
        for (const accounts of [draft, published]) {
          expect(accounts).toEqual([
            {
              label: "Tài khoản demo",
              bankName: "Vietcombank",
              bankBin: "970436",
              accountNumber: "0000000000",
              accountName: "NGUYEN VAN A",
              side: "both",
            },
          ]);
          for (const side of ["groom", "bride", "both"] as const) {
            expect(pickGiftAccount(accounts, side)).toMatchObject({ bin: "970436", accountNumber: "0000000000" });
          }
        }
        expect(sampleLeftovers(row.publishedContent)).toEqual([]);
      });
    });

    it("seeds no account without a demo deployment, even with the variables set", async () => {
      const { APP_DEMO_DEPLOYMENT: _flag, ...notDemo } = demoGift;
      for (const env of [undefined, {}, notDemo]) {
        await inRollback(async (tx) => {
          await seedDemo(await tenantIn(tx), env === undefined ? undefined : { env });
          const { published, row } = await accountsOf(tx, DEMO_VN.slug);
          expect(published).toEqual([]);
          expect(JSON.stringify(row.publishedContent)).not.toContain("970436");
        });
      }
    });

    it("JP keeps its own accounts on a demo deployment", async () => {
      await inRollback(async (tx) => {
        await seedDemo(await tenantIn(tx, "Asia/Tokyo"), { env: demoGift });
        const { published } = await accountsOf(tx, DEMO_JP.slug);
        expect(published).toEqual([]);
      });
    });

    it("fails before writing when a demo deployment lacks the account", async () => {
      await inRollback(async (tx) => {
        const ctx = await tenantIn(tx);
        await expect(seedDemo(ctx, { env: { APP_DEMO_DEPLOYMENT: "1" } })).rejects.toThrow("DEMO_GIFT_BANK_NAME");
        expect(await tx.select().from(schema.weddings).where(eq(schema.weddings.tenantId, ctx.tenantId))).toEqual([]);
      });
    });
  });

  it("names the demo couples as DEMO-PLAN does, apart from the template samples", async () => {
    await inRollback(async (tx) => {
      const vn = await tenantIn(tx);
      await seedDemo(vn);
      const jp = await tenantIn(tx, "Asia/Tokyo");
      await seedDemo(jp);
      const contentOf = async (slug: string) =>
        (await tx.select().from(schema.weddings).where(eq(schema.weddings.slug, slug)))[0]!.content as {
          couple: Record<"groom" | "bride", Record<string, string>>;
          share: { title: string; description: string };
        };
      const vnContent = await contentOf(DEMO_VN.slug);
      expect(vnContent.couple.groom).toMatchObject({ name: "Khoa", fullName: "Trần Minh Khoa" });
      expect(vnContent.couple.bride).toMatchObject({ name: "Hà", fullName: "Lê Thị Thu Hà" });
      expect(vnContent.share.title).toBe("Khoa & Hà báo hỷ");
      const jpContent = await contentOf(DEMO_JP.slug);
      expect(jpContent.couple.groom).toMatchObject({ name: "健太", fullName: "佐藤 健太", reading: "さとう けんた" });
      expect(jpContent.couple.bride).toMatchObject({ name: "美紗", fullName: "高橋 美紗", reading: "たかはし みさ" });
      expect(jpContent.share.title).toBe("健太と美紗 結婚式のご案内");
    });
  });
});
