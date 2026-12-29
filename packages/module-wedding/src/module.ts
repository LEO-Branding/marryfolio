import { and, asc, eq, isNull, schema } from "@app/db";
import { MIME_SETS, defineModule, type TenantContext } from "@app/core";
import { isLocale, type Locale } from "@app/shared/locale";
import { z } from "zod";
import { eventLabel } from "./events.js";
import { MAX_PARTY_CAP, lockInviteCodes, newInviteCodes, type GuestSide } from "./guests.js";
import { GUESTS_PRINT_SETS, WEDDING_PREMIUM_TEMPLATES } from "./features.js";
import { WEDDING_MAIL_TEMPLATES } from "./mail.js";
import { newGuestToken } from "./token.js";
import { budgetModule } from "./budget/module.js";
import { giftsModule } from "./gifts/module.js";
import { scheduleModule } from "./schedule/module.js";
import { seedDemo } from "./seed.js";
import { requireWedding } from "./weddings.js";

// validateModules wants every action and hook id prefixed by its module id, so the wedding domain is
// several modules (wedding, guests, rsvp, schedule, budget, gifts) that ship and register together.
export const WEDDING_ACTIONS = [
  "wedding.read",
  "wedding.write",
  "wedding.publish",
  "guests.read",
  "guests.write",
  "guests.print",
  "rsvp.read",
  "schedule.read",
  "schedule.write",
  "budget.read",
  "budget.write",
  "gifts.read",
  "gifts.write",
] as const;

const SIDE_ALIASES: Record<GuestSide, string[]> = {
  groom: ["groom", "trai", "nhà trai", "新郎", "新郎側"],
  bride: ["bride", "gái", "nhà gái", "新婦", "新婦側"],
  both: ["", "both", "cả hai", "chung", "両家", "共通"],
};
const sideOf = (raw: string): GuestSide | undefined => {
  const v = raw.trim().toLowerCase().normalize("NFC");
  return (Object.keys(SIDE_ALIASES) as GuestSide[]).find((s) => SIDE_ALIASES[s].includes(v));
};

const blankToNull = (v: string) => (v === "" ? null : v);

const guestRowSchema = z.object({
  name: z.string().trim().min(1).max(200),
  honorific: z.string().trim().max(50),
  side: z
    .string()
    .transform((v) => sideOf(v) ?? v)
    .pipe(z.enum(schema.GUEST_SIDES)),
  group: z.string().trim().max(100).transform(blankToNull),
  party: z
    .string()
    .trim()
    .transform((v) => (v === "" ? 1 : Number(v)))
    .pipe(z.number().int().min(1).max(MAX_PARTY_CAP)),
  locale: z
    .string()
    .trim()
    .transform(blankToNull)
    .pipe(z.enum(["vi", "ja"]).nullable()),
});
type GuestRow = z.output<typeof guestRowSchema>;

// Cell text in the requester's locale. Every side label is also an import alias above, so an export imports back.
const SIDE_LABELS: Record<Locale, Record<string, string>> = {
  vi: { groom: "Nhà trai", bride: "Nhà gái", both: "Cả hai" },
  ja: { groom: "新郎側", bride: "新婦側", both: "両家" },
};
const GUEST_STATUS: Record<Locale, { live: string; revoked: string }> = {
  vi: { live: "Đang dùng", revoked: "Đã thu hồi" },
  ja: { live: "有効", revoked: "無効" },
};
const ATTENDING: Record<Locale, { pending: string; yes: string; no: string }> = {
  vi: { pending: "Chưa trả lời", yes: "Tham dự", no: "Không tham dự" },
  ja: { pending: "未回答", yes: "出席", no: "欠席" },
};

// A tenant without a wedding has no invitations, so the export is simply empty.
async function weddingLocale(ctx: TenantContext): Promise<Locale> {
  const [w] = await ctx.db
    .select({ defaultLocale: schema.weddings.defaultLocale })
    .from(schema.weddings)
    .where(eq(schema.weddings.tenantId, ctx.tenantId));
  return w && isLocale(w.defaultLocale) ? w.defaultLocale : "vi";
}

async function guestExportRows(ctx: TenantContext, opts?: { limit?: number; locale?: Locale }) {
  const locale = opts?.locale ?? (await weddingLocale(ctx));
  const g = schema.guests;
  const query = ctx.db
    .select()
    .from(g)
    .where(eq(g.tenantId, ctx.tenantId))
    .orderBy(asc(g.createdAt), asc(g.displayName), asc(g.id));
  const rows = await (opts?.limit === undefined ? query : query.limit(opts.limit));
  return rows.map((r) => ({
    name: r.displayName,
    code: r.inviteCode,
    furigana: r.furigana ?? "",
    honorific: r.honorific,
    side: SIDE_LABELS[locale][r.side] ?? r.side,
    group: r.groupLabel ?? "",
    party: r.partyCap,
    locale: r.locale ?? "",
    status: r.revokedAt === null ? GUEST_STATUS[locale].live : GUEST_STATUS[locale].revoked,
    createdAt: r.createdAt,
  }));
}

/** One row per invitation of a non-revoked guest to an RSVP-enabled event, answered or not. */
async function rsvpExportRows(ctx: TenantContext, opts?: { limit?: number; locale?: Locale }) {
  const g = schema.guests;
  const ge = schema.guestEvents;
  const ev = schema.weddingEvents;
  const a = schema.rsvpEventAnswers;
  const r = schema.rsvpResponses;
  const locale = opts?.locale ?? (await weddingLocale(ctx));
  const query = ctx.db
    .select({ guest: g, event: ev, answer: a, response: r })
    .from(ge)
    .innerJoin(g, and(eq(g.tenantId, ge.tenantId), eq(g.id, ge.guestId)))
    .innerJoin(ev, and(eq(ev.tenantId, ge.tenantId), eq(ev.id, ge.eventId)))
    .leftJoin(a, and(eq(a.tenantId, ge.tenantId), eq(a.guestId, ge.guestId), eq(a.eventId, ge.eventId)))
    .leftJoin(r, and(eq(r.tenantId, ge.tenantId), eq(r.guestId, ge.guestId)))
    .where(and(eq(ge.tenantId, ctx.tenantId), isNull(g.revokedAt), eq(ev.rsvpEnabled, true)))
    .orderBy(asc(g.createdAt), asc(g.displayName), asc(g.id), asc(ev.sort), asc(ev.startsAt), asc(ev.id));
  const rows = await (opts?.limit === undefined ? query : query.limit(opts.limit));
  return rows.map(({ guest, event, answer, response }) => ({
    guest: guest.displayName,
    side: SIDE_LABELS[locale][guest.side] ?? guest.side,
    group: guest.groupLabel ?? "",
    event: eventLabel(event, locale),
    attending: answer === null ? ATTENDING[locale].pending : answer.attending ? ATTENDING[locale].yes : ATTENDING[locale].no,
    adults: answer?.adults ?? null,
    children: answer?.children ?? null,
    dietary: answer?.dietary ?? "",
    message: response?.message ?? "",
    submittedAt: answer?.updatedAt ?? null,
    furigana: response?.furigana ?? "",
    postalCode: response?.postalCode ?? "",
    address: response?.address ?? "",
    contact: response?.contact ?? "",
  }));
}

export const weddingModule = defineModule({
  id: "wedding",
  actions: ["wedding.read", "wedding.write", "wedding.publish"],
  features: [WEDDING_PREMIUM_TEMPLATES],
  nav: [{ href: "/wedding", label: { vi: "Đám cưới", ja: "結婚式" }, action: "wedding.read", order: 10 }],
  mailTemplates: WEDDING_MAIL_TEMPLATES,
  // Only this module seeds: one seeder builds the wedding, its guests and their answers in order.
  seedDemo,
  filePurposes: [
    {
      id: "wedding.image",
      maxBytes: 8 * 1024 * 1024,
      mimes: MIME_SETS.images,
      writeAction: "wedding.write",
      readAction: "wedding.read",
    },
  ],
});

export const guestsModule = defineModule({
  id: "guests",
  actions: ["guests.read", "guests.write", "guests.print"],
  features: [GUESTS_PRINT_SETS],
  nav: [{ href: "/guests", label: { vi: "Khách mời", ja: "ゲスト" }, action: "guests.read", order: 20 }],
  exports: [
    {
      id: "guests.all",
      label: { vi: "Khách mời", ja: "ゲスト" },
      action: "guests.read",
      // The Japanese headers equal the import aliases below (氏名, 敬称, 側, グループ, 人数, 言語): an export imports back.
      columns: [
        { key: "name", header: { vi: "Họ tên", ja: "氏名" } },
        { key: "code", header: { vi: "Mã mời", ja: "招待コード" } },
        { key: "furigana", header: { vi: "Furigana", ja: "ふりがな" } },
        { key: "honorific", header: { vi: "Xưng hô", ja: "敬称" } },
        { key: "side", header: { vi: "Nhà", ja: "側" } },
        { key: "group", header: { vi: "Nhóm", ja: "グループ" } },
        { key: "party", header: { vi: "Số người", ja: "人数" }, kind: "number" },
        { key: "locale", header: { vi: "Ngôn ngữ", ja: "言語" } },
        { key: "status", header: { vi: "Trạng thái", ja: "状態" } },
        { key: "createdAt", header: { vi: "Ngày tạo", ja: "作成日時" }, kind: "datetime" },
      ],
      rows: guestExportRows,
    },
  ],
  imports: [
    {
      id: "guests.create",
      label: { vi: "Khách mời", ja: "ゲスト" },
      action: "guests.write",
      columns: [
        { key: "name", headers: ["họ tên", "氏名", "name"] },
        { key: "honorific", headers: ["xưng hô", "敬称", "honorific"] },
        { key: "side", headers: ["nhà", "側", "side"] },
        { key: "group", headers: ["nhóm", "グループ", "group"] },
        { key: "party", headers: ["số người", "人数", "party"] },
        { key: "locale", headers: ["ngôn ngữ", "言語", "locale"] },
      ],
      rowSchema: guestRowSchema,
      // Imported guests are invited to every RSVP-enabled event that is not family-only; the couple adjusts per guest.
      async commit(txCtx, rows: GuestRow[]) {
        // Through txCtx.db so a failure later in the import rolls these rows back.
        const wedding = await requireWedding(txCtx.db, txCtx.tenantId);
        const ev = schema.weddingEvents;
        const events = await txCtx.db
          .select({ id: ev.id })
          .from(ev)
          .where(and(eq(ev.tenantId, txCtx.tenantId), eq(ev.rsvpEnabled, true), eq(ev.familyOnly, false)));
        await lockInviteCodes(txCtx.db, txCtx.tenantId);
        const codes = await newInviteCodes(txCtx.db, txCtx.tenantId, rows.length);
        // Chunked: Postgres allows 65,535 bind parameters per statement.
        for (let at = 0; at < rows.length; at += 500) {
          const inserted = await txCtx.db
            .insert(schema.guests)
            .values(
              rows.slice(at, at + 500).map((row, i) => ({
                tenantId: txCtx.tenantId,
                weddingId: wedding.id,
                displayName: row.name,
                honorific: row.honorific,
                side: row.side,
                groupLabel: row.group,
                partyCap: row.party,
                locale: row.locale,
                token: newGuestToken(),
                inviteCode: codes[at + i]!,
              })),
            )
            .returning({ id: schema.guests.id });
          const links = inserted.flatMap((guest) =>
            events.map((e) => ({ tenantId: txCtx.tenantId, guestId: guest.id, eventId: e.id })),
          );
          for (let l = 0; l < links.length; l += 5000) {
            await txCtx.db.insert(schema.guestEvents).values(links.slice(l, l + 5000));
          }
        }
        return { created: rows.length, updated: 0 };
      },
    },
  ],
});

export const rsvpModule = defineModule({
  id: "rsvp",
  actions: ["rsvp.read"],
  nav: [{ href: "/rsvp", label: { vi: "Xác nhận tham dự", ja: "出欠のご回答" }, action: "rsvp.read", order: 30 }],
  exports: [
    {
      id: "rsvp.all",
      label: { vi: "Trả lời tham dự", ja: "出欠の回答" },
      action: "rsvp.read",
      columns: [
        { key: "guest", header: { vi: "Khách", ja: "ゲスト" } },
        { key: "side", header: { vi: "Nhà", ja: "側" } },
        { key: "group", header: { vi: "Nhóm", ja: "グループ" } },
        { key: "event", header: { vi: "Sự kiện", ja: "式" } },
        { key: "attending", header: { vi: "Tham dự", ja: "出欠" } },
        { key: "adults", header: { vi: "Người lớn", ja: "大人" }, kind: "number" },
        { key: "children", header: { vi: "Trẻ em", ja: "子ども" }, kind: "number" },
        { key: "dietary", header: { vi: "Ăn uống", ja: "アレルギー・苦手な食材" } },
        { key: "message", header: { vi: "Lời nhắn", ja: "メッセージ" } },
        { key: "submittedAt", header: { vi: "Trả lời lúc", ja: "回答日時" }, kind: "datetime" },
        { key: "furigana", header: { vi: "Furigana", ja: "ふりがな" } },
        { key: "postalCode", header: { vi: "Mã bưu chính", ja: "郵便番号" } },
        { key: "address", header: { vi: "Địa chỉ", ja: "住所" } },
        { key: "contact", header: { vi: "Liên hệ", ja: "連絡先" } },
      ],
      rows: rsvpExportRows,
    },
  ],
});

/** Register all of them, in this order, in app-config's module list. */
export const weddingModules = [
  weddingModule,
  guestsModule,
  rsvpModule,
  scheduleModule,
  budgetModule,
  giftsModule,
] as const;
