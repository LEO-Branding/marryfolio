import { julianDayNumber, type LunarDate } from "./lunar.js";

const CAN = ["Giáp", "Ất", "Bính", "Đinh", "Mậu", "Kỷ", "Canh", "Tân", "Nhâm", "Quý"] as const;
const CHI = [
  "Tý",
  "Sửu",
  "Dần",
  "Mão",
  "Thìn",
  "Tỵ",
  "Ngọ",
  "Mùi",
  "Thân",
  "Dậu",
  "Tuất",
  "Hợi",
] as const;

function canChi(canIndex: number, chiIndex: number): string {
  return `${CAN[canIndex % 10]} ${CHI[chiIndex % 12]}`;
}

/** Can chi of a lunar year, e.g. 2026 → "Bính Ngọ". */
export function yearCanChi(lunarYear: number): string {
  return canChi(lunarYear + 6, lunarYear + 8);
}

/** Can chi of a Gregorian day; independent of time zone. */
export function dayCanChi(y: number, m: number, d: number): string {
  const jd = julianDayNumber(y, m, d);
  return canChi(jd + 9, jd + 1);
}

/** "ngày 12 tháng 2 năm Bính Ngọ"; a leap month prints as "tháng 2 nhuận". */
export function formatAmLich(date: LunarDate): string {
  const month = date.leap ? `${date.month} nhuận` : `${date.month}`;
  return `ngày ${date.day} tháng ${month} năm ${yearCanChi(date.year)}`;
}
