import { rokuyo, toLunar } from "@app/calendar";
import { addDays, daysBetween, todayIn, type IsoDate } from "@app/shared/dates";
import type { DemoDataset } from "./types.js";

// Eight weeks leaves a countdown and a run-of-show to look at; an unfitting weekend is skipped, so up to ten.
const MIN_DAYS_AHEAD = 56;
const SATURDAY = 6;

const ymd = (date: IsoDate) => date.split("-").map(Number) as [number, number, number];
const dayOf = (iso: string): IsoDate => iso.slice(0, 10);

/** The last days of the lunar year (29 and 30) and the first three of Tết: no family holds a ceremony then. */
function isTet(date: IsoDate): boolean {
  const { month, day } = toLunar(...ymd(date), 7);
  return (month === 12 && day >= 29) || (month === 1 && day <= 3);
}

function fits(data: DemoDataset, shift: number): boolean {
  if (data.market === "jp") return rokuyo(...ymd(addDays(data.weddingDay, shift))) !== "仏滅";
  return data.events.every((e) => !isTet(addDays(dayOf(e.startsAt), shift)));
}

/** Whole weeks (in days) that move the dataset's wedding to the first fitting weekend at least eight weeks after `now`. */
export function demoShiftDays(data: DemoDataset, now: Date, timeZone: string): number {
  let saturday = addDays(todayIn(timeZone, now), MIN_DAYS_AHEAD);
  while (new Date(`${saturday}T00:00:00Z`).getUTCDay() !== SATURDAY) saturday = addDays(saturday, 1);
  let shift = daysBetween(data.weddingDay, saturday);
  while (!fits(data, shift)) shift += 7;
  return shift;
}

// Greeting of a formal Japanese letter by the month it is sent, January first; each fits its whole month but August.
const SEASONS = ["厳寒", "梅花", "早春", "春暖", "新緑", "初夏", "盛夏", "残暑", "初秋", "秋冷", "向寒", "師走"];
const DIGITS = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九"];

/** 1 to 99 in kanji numerals. */
function kanji(n: number): string {
  const tens = Math.floor(n / 10);
  return (tens > 1 ? DIGITS[tens]! : "") + (tens > 0 ? "十" : "") + DIGITS[n % 10]!;
}

function letterSentOn(date: IsoDate): { season: string; dateline: string } {
  const [year, month, day] = ymd(date);
  // 残暑 is only said from 立秋 (7 or 8 August) on.
  const season = month === 8 && day < 8 ? "盛夏" : SEASONS[month - 1]!;
  return { season: `${season}の候`, dateline: `令和${kanji(year - 2018)}年${kanji(month)}月吉日` };
}

/**
 * `data` with every date moved by {@link demoShiftDays}, so a demo reset every night always shows a wedding ahead.
 * Weekdays, times and distances between the events stay; lunar dates and the share text are computed from the events.
 */
export function upcomingDataset(data: DemoDataset, now: Date, timeZone: string): DemoDataset {
  const shift = demoShiftDays(data, now, timeZone);
  const move = (iso: string) => addDays(dayOf(iso), shift) + iso.slice(10);
  return {
    ...data,
    weddingDay: addDays(data.weddingDay, shift),
    content: data.market === "jp" ? { ...data.content, letter: letterSentOn(todayIn(timeZone, now)) } : data.content,
    events: data.events.map((e) => ({
      ...e,
      startsAt: move(e.startsAt),
      ...(e.doorsAt !== undefined ? { doorsAt: move(e.doorsAt) } : {}),
      schedule: e.schedule.map((s) => ({ ...s, at: move(s.at) })),
    })),
    budget: data.budget.map((b) => ({ ...b, due: b.due === null ? null : addDays(b.due, shift) })),
  };
}
