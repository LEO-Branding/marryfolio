import { toLunar } from "./lunar.js";

export type Rokuyo = "大安" | "赤口" | "先勝" | "友引" | "先負" | "仏滅";

const ROKUYO: readonly Rokuyo[] = ["大安", "赤口", "先勝", "友引", "先負", "仏滅"];

/** 六曜 of a Gregorian date, from its 旧暦 date in Japan Standard Time (UTC+9). */
export function rokuyo(y: number, m: number, d: number): Rokuyo {
  const lunar = toLunar(y, m, d, 9);
  return ROKUYO[(lunar.month + lunar.day) % 6] as Rokuyo;
}
