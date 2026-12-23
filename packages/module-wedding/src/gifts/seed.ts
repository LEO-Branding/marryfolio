import { actorOf, audit, type TenantContext } from "@app/core";
import { and, count, eq, schema } from "@app/db";
import { addDays, daysBetween, todayIn } from "@app/shared/dates";
import { assignMissingInviteCodes, lockInviteCodes, takenInviteCodes } from "../guests.js";
import { getWedding } from "../weddings.js";
import { createGiftEntry } from "./entries.js";
import { statementExternalRef } from "./statement-import.js";

// Demo gift ledger of the sample wedding. Guests are matched by display name: the guest list is
// seeded elsewhere and may not hold every name yet, so a missing one is skipped, never an error.

type Dataset = {
  /** Fixed invite codes by guest display name. */
  codes: Record<string, string>;
  /** Cash envelopes recorded by hand. */
  cash: { guest: string; amount: number; receivedOn: string; note: string }[];
  /** A pre-seeded statement batch (JP only: the visitor imports the VN file by hand during the tour). */
  batch?: {
    fileName: string;
    currency: string;
    rows: { guest: string | null; receivedOn: string; amount: number; note: string; payerName: string }[];
  };
};

const VN: Dataset = {
  codes: {
    "Nguyễn Văn Nam": "K7M4Q",
    "Trần Văn Hải": "V9N9R",
    "Trần Thị Hồng": "5THYR",
    "Phạm Đức Anh": "VXTMB",
    "Vũ Thanh Tùng": "FFEDV",
    "Đỗ Minh Quân": "746M3",
    "Hoàng Thị Thu": "7ZYC8",
    "Trần Văn Lực": "VAHBQ",
    "Nguyễn Thị Hạnh": "2CNWV",
    "Bùi Quang Huy": "NR7CN",
    "Lê Quang Tuấn": "A8FWK",
    "Lê Thị Hoa": "EVSFJ",
    "Phạm Thị Mai Anh": "8MYZ4",
    "Nguyễn Thị Lan": "57HTA",
    "Đặng Ngọc Ánh": "J858C",
    "Trịnh Văn Dũng": "V7SSG",
    "Phan Thị Yến": "A8ZQ7",
    "Lê Văn Thắng": "GFJXD",
    "Đinh Thu Trang": "KV7WV",
    "Cao Minh Hiếu": "WW5M9",
    "Nguyễn Hữu Thành": "3BJ7P",
    "Võ Thị Bích": "MGEZ9",
    "Hana Sato": "ZDRBQ",
    "Lý Gia Bảo": "8W26P",
  },
  cash: [
    { guest: "Nguyễn Văn Nam", amount: 1_000_000, receivedOn: "2026-12-20", note: "phong bì, mã K7M4Q" },
    { guest: "Trần Văn Hải", amount: 2_000_000, receivedOn: "2026-12-20", note: "phong bì, mã V9N9R" },
    { guest: "Phạm Đức Anh", amount: 500_000, receivedOn: "2026-12-20", note: "phong bì, mã VXTMB" },
    { guest: "Nguyễn Hữu Thành", amount: 1_000_000, receivedOn: "2026-12-20", note: "phong bì, mã 3BJ7P" },
  ],
};

const JP_CASH: [string, number, string][] = [
  ["山田 太郎", 50_000, "M3QH7"],
  ["鈴木 一郎", 30_000, "W2A67"],
  ["田中 由紀", 30_000, "X4B7Y"],
  ["高橋 修", 100_000, "AK72P"],
  ["藤田 誠", 50_000, "QRGYH"],
  ["吉田 春香", 30_000, "AJ3S8"],
];

const JP: Dataset = {
  codes: {
    "山田 太郎": "M3QH7",
    "佐藤 浩二": "KAJKT",
    "佐藤 恵": "ZMYM6",
    "鈴木 一郎": "W2A67",
    "中島 健": "W5F4W",
    "小川 翔太": "2NCXC",
    "石井 直樹": "KRGTN",
    "森本 さやか": "PTQC7",
    "佐藤 和子": "49Q9Z",
    "藤田 誠": "QRGYH",
    "西村 大介": "EPD9B",
    "村上 拓也": "RP65D",
    "高橋 恵子": "NMEZF",
    "高橋 修": "AK72P",
    "田中 由紀": "X4B7Y",
    "伊藤 美穂": "AK642",
    "渡辺 彩": "H97AZ",
    "加藤 真理": "R9EC7",
    "吉田 春香": "AJ3S8",
    "山本 結衣": "FKB6Y",
    "中村 千尋": "WB5VQ",
    "小林 雅人": "X465Y",
    "松本 綾": "3WSC3",
    "井上 智子": "3BYCR",
    "Nguyễn Minh Thư": "2VADB",
    "木村 隆": "BMTNT",
  },
  cash: JP_CASH.map(([guest, amount, code]) => ({ guest, amount, receivedOn: "2027-04-17", note: `受付 ${code}` })),
  batch: {
    fileName: "demo-furikomi.csv",
    currency: "JPY",
    rows: [
      // A bare code in the note: confirmed by code, like an auto-match.
      { guest: "小川 翔太", receivedOn: "2027-04-10", amount: 10_000, note: "ｵｲﾜｲ 2NCXC ｵｶﾞﾜ", payerName: "ｵｶﾞﾜ" },
      // No code: stays in the review queue, where the payer name suggests 渡辺 彩.
      { guest: null, receivedOn: "2027-04-20", amount: 20_000, note: "ｹｯｺﾝｵｲﾜｲ ﾜﾀﾅﾍﾞ", payerName: "ﾜﾀﾅﾍﾞ" },
    ],
  },
};

export const GIFT_DEMO_DATASETS = { vn: VN, jp: JP } as const;

const skip = (what: string) => console.warn(`seed-demo gifts: ${what} skipped (guest or code not available)`);

async function applyCodes(ctx: TenantContext, codes: Record<string, string>): Promise<void> {
  const g = schema.guests;
  await ctx.db.transaction(async (tx) => {
    await lockInviteCodes(tx, ctx.tenantId);
    const taken = await takenInviteCodes(tx, ctx.tenantId);
    for (const [name, code] of Object.entries(codes)) {
      const [row] = await tx
        .select({ id: g.id, inviteCode: g.inviteCode })
        .from(g)
        .where(and(eq(g.tenantId, ctx.tenantId), eq(g.displayName, name)));
      if (!row) {
        skip(`code ${code} for ${name}`);
        continue;
      }
      if (row.inviteCode === code) continue;
      // A code already held by another guest would break the unique index.
      if (taken.has(code)) {
        skip(`code ${code} for ${name} (taken)`);
        continue;
      }
      await tx.update(g).set({ inviteCode: code }).where(and(eq(g.tenantId, ctx.tenantId), eq(g.id, row.id)));
      if (row.inviteCode !== null) taken.delete(row.inviteCode);
      taken.add(code);
    }
  });
}

async function guestByName(db: TenantContext["db"], tenantId: string, name: string) {
  const g = schema.guests;
  const [row] = await db
    .select({ id: g.id, side: g.side })
    .from(g)
    .where(and(eq(g.tenantId, tenantId), eq(g.displayName, name)));
  return row ?? null;
}

async function seedBatch(ctx: TenantContext, weddingId: string, batch: NonNullable<Dataset["batch"]>): Promise<void> {
  const gb = schema.giftImportBatches;
  const ge = schema.giftEntries;
  const [have] = await ctx.db
    .select({ id: gb.id })
    .from(gb)
    .where(and(eq(gb.tenantId, ctx.tenantId), eq(gb.fileName, batch.fileName)));
  if (have) return;
  await ctx.db.transaction(async (tx) => {
    const [row] = await tx
      .insert(gb)
      .values({ tenantId: ctx.tenantId, weddingId, fileName: batch.fileName, fileId: null, rowCount: 0, createdBy: ctx.userId })
      .returning({ id: gb.id });
    let created = 0;
    for (const r of batch.rows) {
      const guest = r.guest === null ? null : await guestByName(tx, ctx.tenantId, r.guest);
      if (r.guest !== null && !guest) {
        skip(`import row ${r.note}`);
        continue;
      }
      const inserted = await tx
        .insert(ge)
        .values({
          tenantId: ctx.tenantId,
          weddingId,
          guestId: guest?.id ?? null,
          amount: r.amount,
          currency: batch.currency,
          method: "transfer",
          receivedOn: r.receivedOn,
          side: guest?.side ?? "both",
          source: "import",
          importBatchId: row!.id,
          status: guest ? "confirmed" : "needs_review",
          matchedBy: guest ? "code" : null,
          payerName: r.payerName,
          bankNote: r.note,
          externalRef: statementExternalRef(
            { line: 0, date: r.receivedOn, amount: r.amount, note: r.note, payerName: r.payerName, bankRef: null },
            0,
          ),
        })
        .onConflictDoNothing({ target: [ge.tenantId, ge.externalRef] })
        .returning({ id: ge.id });
      created += inserted.length;
    }
    await tx.update(gb).set({ rowCount: created }).where(and(eq(gb.tenantId, ctx.tenantId), eq(gb.id, row!.id)));
    await audit(tx, actorOf(ctx), {
      action: "gift.import",
      targetType: "gift_import",
      targetId: row!.id,
      summary: { batchId: row!.id, created },
    });
  });
}

/**
 * The dataset with its latest gift dated today and the others as far apart as they were. They do not follow the
 * wedding, which lies ahead: a gift is recorded on the day it arrives.
 */
function datedUpTo(data: Dataset, today: string): Dataset {
  const dates = [...data.cash, ...(data.batch?.rows ?? [])].map((r) => r.receivedOn).sort();
  const shift = daysBetween(dates.at(-1)!, today);
  const move = <T extends { receivedOn: string }>(row: T): T => ({ ...row, receivedOn: addDays(row.receivedOn, shift) });
  return {
    ...data,
    cash: data.cash.map(move),
    ...(data.batch ? { batch: { ...data.batch, rows: data.batch.rows.map(move) } } : {}),
  };
}

/**
 * Demo codes, cash envelopes and (JP) one statement batch; every guest the dataset names is looked up by name.
 * With `opts.now` the gifts are dated up to that day.
 */
export async function seedGiftsDemo(ctx: TenantContext, opts?: { now?: Date }): Promise<void> {
  const wedding = await getWedding(ctx);
  if (!wedding) {
    await assignMissingInviteCodes(ctx);
    return;
  }
  const fixed = wedding.market === "jp" ? JP : VN;
  const data = opts?.now ? datedUpTo(fixed, todayIn(ctx.timezone, opts.now)) : fixed;
  await applyCodes(ctx, data.codes);
  await assignMissingInviteCodes(ctx);

  // A tenant that already has gifts keeps them: re-seeding must not double the ledger.
  const [existing] = await ctx.db
    .select({ n: count() })
    .from(schema.giftEntries)
    .where(eq(schema.giftEntries.tenantId, ctx.tenantId));
  if ((existing?.n ?? 0) > 0) return;
  for (const c of data.cash) {
    const guest = await guestByName(ctx.db, ctx.tenantId, c.guest);
    if (!guest) {
      skip(`envelope of ${c.guest}`);
      continue;
    }
    await createGiftEntry(ctx, { guestId: guest.id, amount: c.amount, method: "cash", receivedOn: c.receivedOn, note: c.note });
  }
  if (data.batch) await seedBatch(ctx, wedding.id, data.batch);
}
