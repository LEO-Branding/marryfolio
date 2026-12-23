import { eq, or, schema } from "@app/db";
import type { TenantContext } from "@app/core";
import { upsertBudgetCategory, upsertBudgetItem } from "./budget/index.js";
import { DEMO_JP, DEMO_VN, demoDatasetFor, readDemoGiftAccount, upcomingDataset, type DemoDataset } from "./demo/index.js";
import type { GiftAccount } from "./vietqr.js";
import { upsertEvent } from "./events.js";
import { upsertScheduleItem } from "./schedule/items.js";
import { deriveShare } from "./sample-text.js";
import { createWedding, publish, saveContent, setTemplate } from "./weddings.js";

/** The fixed link token of a demo guest, for the e2e specs and a reviewer. Tokens only exist in demo tenants. */
export const demoGuestToken = (market: DemoDataset["market"], key: string): string =>
  (market === "jp" ? DEMO_JP : DEMO_VN).tokenOf(key);

/**
 * Demo tenant only: the Japanese dataset for an Asia/Tokyo tenant, the Vietnamese one for every other, each as a
 * published wedding with events, run-of-show, budget and guests (some already answered). A tenant that already has a
 * wedding is left alone, and so is any tenant once another one holds the dataset's slug: slug and tokens are global,
 * so a second demo tenant of the same market in one database cannot have its own copy.
 *
 * `opts.env` carries the demo deployment's gift account (DEMO_GIFT_*, see readDemoGiftAccount); the Vietnamese
 * wedding then shows it instead of the template's fictional one. Validated before the first write.
 *
 * `opts.now` moves the wedding to a weekend about two months later (the nightly reset passes it). Without it the
 * dataset's fixed dates are used, which e2e, the review scenarios and a self-hosted demo tenant rely on.
 */
export async function seedDemo(ctx: TenantContext, opts?: { env?: Record<string, string | undefined>; now?: Date }): Promise<void> {
  const fixed = demoDatasetFor(ctx.timezone);
  const dataset = opts?.now ? upcomingDataset(fixed, opts.now, ctx.timezone) : fixed;
  const giftAccount = readDemoGiftAccount(opts?.env ?? {});
  const found = await ctx.db
    .select({ tenantId: schema.weddings.tenantId })
    .from(schema.weddings)
    .where(or(eq(schema.weddings.tenantId, ctx.tenantId), eq(schema.weddings.slug, dataset.slug)));
  if (found.length > 0) {
    // console.log, not warn: the job prints its own success line either way, so this is the only trace of the skip.
    console.log(
      found.some((w) => w.tenantId === ctx.tenantId)
        ? "seed-demo: this tenant already has a wedding; nothing seeded"
        : `seed-demo: demo wedding ${dataset.slug} already exists in another tenant; this tenant gets no demo wedding`,
    );
    return;
  }
  // One transaction: a failure midway must not leave a half-built wedding that the check above then skips forever.
  await ctx.db.transaction((tx) =>
    buildDemo({ ...ctx, db: tx }, dataset, dataset.market === "vn" ? giftAccount : null),
  );
}

type Json = Record<string, unknown>;

// Invitation content in the market's language, like the share text: only the Vietnamese demo shows a gift account.
const DEMO_GIFT_NOTE = "Nếu không tiện tới dự, anh chị có thể gửi lời chúc và quà mừng qua tài khoản dưới đây.";
const objectOr = (v: unknown): Json => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Json) : {});

/** `draft` with the dataset's names, message and closing, and the share text derived from them. */
function demoContent(draft: unknown, data: DemoDataset, giftAccount: GiftAccount | null): Json {
  const own = data.content;
  const base = structuredClone(objectOr(draft));
  const couple = objectOr(base.couple);
  const out: Json = {
    ...base,
    couple: {
      ...couple,
      groom: { ...objectOr(couple.groom), ...own.couple.groom },
      bride: { ...objectOr(couple.bride), ...own.couple.bride },
    },
    message: { ...objectOr(base.message), ...own.message },
    labels: { ...objectOr(base.labels), closing: own.closing },
    ...(own.letter ? { letter: { ...objectOr(base.letter), ...own.letter } } : {}),
    ...(giftAccount
      ? { gift: { ...objectOr(base.gift), enabled: true, declined: false, note: DEMO_GIFT_NOTE, accounts: [giftAccount] } }
      : {}),
  };
  const events = data.events.map((e) => ({ kind: e.kind, startsAt: new Date(e.startsAt) }));
  out.share = { ...objectOr(base.share), ...deriveShare(out, events, data.market) };
  return out;
}

async function buildDemo(ctx: TenantContext, data: DemoDataset, giftAccount: GiftAccount | null): Promise<void> {
  const wedding = await createWedding(ctx, { market: data.market, slug: data.slug, title: data.title });
  // The template fills the draft from its sample; the couple's own text then replaces every part the editor flags as
  // sample text, so the published demo is what a couple who finished the editor would have.
  const seeded = await setTemplate(ctx, data.templateId);
  await saveContent(ctx, demoContent(seeded.content, data, giftAccount));

  const eventIds = new Map<string, string>();
  for (const [sort, e] of data.events.entries()) {
    const row = await upsertEvent(ctx, {
      kind: e.kind,
      ...(e.title !== undefined ? { title: e.title } : {}),
      startsAt: new Date(e.startsAt),
      ...(e.doorsAt !== undefined ? { doorsAt: new Date(e.doorsAt) } : {}),
      venueName: e.venueName,
      ...(e.address !== undefined ? { address: e.address } : {}),
      ...(e.notes !== undefined ? { notes: e.notes } : {}),
      familyOnly: e.familyOnly,
      rsvpEnabled: e.rsvpEnabled,
      sort,
    });
    eventIds.set(e.key, row.id);
    for (const [i, item] of e.schedule.entries()) {
      await upsertScheduleItem(ctx, {
        eventId: row.id,
        startsAt: new Date(item.at),
        endsAt: null,
        title: item.title,
        ...(item.owners !== undefined ? { owners: item.owners } : {}),
        ...(item.side !== undefined ? { side: item.side } : {}),
        ...(item.auspiciousNote !== undefined ? { auspiciousNote: item.auspiciousNote } : {}),
        sort: i,
      });
    }
  }

  // Not seedDefaultCategories: the dataset names its own categories, in the order it first uses them.
  const categoryIds = new Map<string, string>();
  for (const row of data.budget) {
    if (categoryIds.has(row.category)) continue;
    const category = await upsertBudgetCategory(ctx, { name: row.category, sort: categoryIds.size });
    categoryIds.set(row.category, category.id);
  }
  for (const [sort, row] of data.budget.entries()) {
    await upsertBudgetItem(ctx, {
      categoryId: categoryIds.get(row.category)!,
      title: row.title,
      ...(row.vendor !== undefined ? { vendor: row.vendor } : {}),
      estimateAmount: row.estimate,
      actualAmount: row.actual,
      paidAmount: row.paid,
      dueDate: row.due,
      payerSide: row.side,
      ...(row.notes !== undefined ? { notes: row.notes } : {}),
      sort,
    });
  }

  const guestIds = new Map<string, string>();
  for (const g of data.guests) {
    const [row] = await ctx.db
      .insert(schema.guests)
      .values({
        tenantId: ctx.tenantId,
        weddingId: wedding.id,
        displayName: g.displayName,
        furigana: g.furigana ?? null,
        honorific: g.honorific,
        side: g.side,
        groupLabel: g.groupLabel,
        partyCap: g.partyCap,
        locale: g.locale,
        token: data.tokenOf(g.key),
      })
      .returning({ id: schema.guests.id });
    guestIds.set(g.key, row!.id);
    const invited = data.events.filter((e) => e.invite(g));
    if (invited.length > 0) {
      await ctx.db
        .insert(schema.guestEvents)
        .values(invited.map((e) => ({ tenantId: ctx.tenantId, guestId: row!.id, eventId: eventIds.get(e.key)! })));
    }
  }

  await publish(ctx);

  // Direct rows, not submitRsvp: that takes a Db and opens its own transaction, while a seeder gets a DbOrTx, and a
  // seed must not enqueue admin mail anyway.
  const now = new Date();
  for (const g of data.guests) {
    if (g.answer === null) continue;
    const guestId = guestIds.get(g.key)!;
    await ctx.db.insert(schema.rsvpResponses).values({
      tenantId: ctx.tenantId,
      guestId,
      message: g.message ?? null,
      furigana: g.address?.furigana ?? null,
      postalCode: g.address?.postalCode ?? null,
      address: g.address?.address ?? null,
      submittedAt: now,
      updatedAt: now,
    });
    const answered = data.events.filter((e) => e.seedAnswers && e.invite(g));
    if (answered.length > 0) {
      await ctx.db.insert(schema.rsvpEventAnswers).values(
        answered.map((e) => ({
          tenantId: ctx.tenantId,
          guestId,
          eventId: eventIds.get(e.key)!,
          attending: g.answer !== "no",
          adults: g.answer === "no" ? 0 : g.answer!,
          children: 0,
          updatedAt: now,
        })),
      );
    }
  }
}
