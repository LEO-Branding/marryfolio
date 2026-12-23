import type { GuestSide } from "../guests.js";
import type { EventKind } from "../events.js";

export type SchedulePresetRow = {
  /** Minutes from the event's start; negative = before. */
  offsetMin: number;
  durationMin: number | null;
  side: GuestSide;
  vi: string;
  ja: string;
};

const row = (offsetMin: number, durationMin: number | null, side: GuestSide, vi: string, ja: string): SchedulePresetRow => ({
  offsetMin,
  durationMin,
  side,
  vi,
  ja,
});

// Source: research-customs; native review of the vi/ja wording is still pending.
export const SCHEDULE_PRESETS: Record<EventKind, SchedulePresetRow[]> = {
  vn_an_hoi: [
    row(-60, 30, "groom", "Nhà trai tập trung, chuẩn bị tráp lễ", "新郎側集合・結納品の準備"),
    row(-30, 30, "groom", "Đoàn nhà trai xuất phát", "新郎側出発"),
    row(0, 15, "both", "Đến nhà gái, trao tráp lễ", "新婦宅到着・結納品の授受"),
    row(15, 30, "both", "Hai họ phát biểu, giới thiệu", "両家挨拶・紹介"),
    row(45, 30, "both", "Cô dâu ra mắt, thắp hương gia tiên", "新婦のお披露目・祖先への焼香"),
    row(75, 45, "both", "Mời trà, bánh; nhà trai ra về", "お茶とお菓子・新郎側退出"),
  ],
  vn_vu_quy: [
    row(-120, 90, "bride", "Cô dâu trang điểm, chuẩn bị", "新婦の支度・ヘアメイク"),
    row(-30, 30, "groom", "Nhà trai đến, xin dâu", "新郎側到着・新婦を迎える挨拶"),
    row(0, 30, "both", "Lễ gia tiên nhà gái", "新婦家の祖先への儀式"),
    row(30, 30, "both", "Rước dâu, đoàn xe xuất phát", "新婦を迎え車列出発"),
  ],
  vn_thanh_hon: [
    row(0, 30, "both", "Lễ gia tiên nhà trai", "新郎家の祖先への儀式"),
    row(30, 30, "both", "Ra mắt họ hàng nhà trai", "新郎側親族への紹介"),
  ],
  vn_tiec_cuoi: [
    row(-60, 60, "both", "Đón khách, chụp ảnh", "受付・写真撮影"),
    row(0, 15, "both", "Khai tiệc, chào mừng", "開宴・歓迎の挨拶"),
    row(15, 15, "both", "Nghi thức cắt bánh, rót rượu", "ケーキ入刀・シャンパンタワー"),
    row(30, 90, "both", "Dùng tiệc, cô dâu chú rể chào bàn", "会食・テーブル挨拶"),
    row(120, null, "both", "Tiễn khách", "送賓"),
  ],
  jp_kyoshiki: [
    row(-90, 60, "both", "Tập trung, thay trang phục", "集合・着付け"),
    row(-30, 20, "both", "Giới thiệu hai họ", "親族紹介"),
    row(0, 30, "both", "Nghi lễ cưới", "挙式"),
    row(30, 15, "both", "Chụp ảnh chung", "集合写真"),
  ],
  jp_hiroen: [
    row(-30, 30, "both", "Đón khách", "受付開始"),
    row(0, 10, "both", "Cô dâu chú rể vào", "新郎新婦入場"),
    row(10, 10, "both", "Lời chào khai tiệc, phát biểu khách chính", "開宴の辞・主賓挨拶"),
    row(20, 40, "both", "Nâng ly, dùng tiệc", "乾杯・歓談"),
    row(60, 30, "both", "Thay trang phục", "お色直し"),
    row(130, 10, "both", "Thư cảm ơn của cô dâu", "花嫁の手紙"),
    row(140, 10, "both", "Lời cảm ơn, kết thúc", "謝辞・お開き"),
  ],
  jp_nijikai: [
    row(-30, 30, "both", "Đón khách", "受付"),
    row(0, 120, "both", "Tiệc thứ hai", "二次会"),
  ],
  other: [],
};

/** False for kinds without a preset (`other`): applying one would add nothing. */
export const hasSchedulePreset = (kind: EventKind): boolean => SCHEDULE_PRESETS[kind].length > 0;
