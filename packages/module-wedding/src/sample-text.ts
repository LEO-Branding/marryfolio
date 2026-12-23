import { getTemplate, listTemplates } from "@app/invitation-templates";
import { MAIN_RECEPTION_KINDS, localParts } from "./event-format.js";

/** Structural JSON equality: arrays and objects compare by content, not by reference. */
export function jsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.hasOwn(b, k) && jsonEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

export function valueAtPath(root: unknown, path: string): unknown {
  let cur = root;
  for (const key of path.split(".")) {
    if (typeof cur !== "object" || cur === null || !Object.hasOwn(cur, key)) return undefined;
    cur = (cur as Record<string, unknown>)[key];
  }
  return cur;
}

const isEmpty = (v: unknown): boolean =>
  v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);

/** True when `value` equals the value at dotted `path` in the sample of ANY registered template. */
export function isSampleValue(path: string, value: unknown): boolean {
  if (isEmpty(value)) return false;
  return listTemplates().some((meta) => {
    const sample = getTemplate(meta.id)?.sample;
    return sample !== undefined && jsonEqual(valueAtPath(sample, path), value);
  });
}

/** Content paths a couple is expected to replace; shown as "sample text left" until they do. */
export const SAMPLE_PATHS = [
  "couple.groom.name",
  "couple.groom.fullName",
  "couple.bride.name",
  "couple.bride.fullName",
  "families",
  "share.title",
  "share.description",
  "message",
  "labels.closing",
  "gift.accounts",
] as const;

/** Dot-free message ids for `SAMPLE_PATHS` (message keys are split on "."). */
export const SAMPLE_PATH_KEYS: Record<(typeof SAMPLE_PATHS)[number], string> = {
  "couple.groom.name": "groomName",
  "couple.groom.fullName": "groomFullName",
  "couple.bride.name": "brideName",
  "couple.bride.fullName": "brideFullName",
  families: "families",
  "share.title": "shareTitle",
  "share.description": "shareDescription",
  message: "message",
  "labels.closing": "closing",
  "gift.accounts": "giftAccounts",
};

type SamplePath = (typeof SAMPLE_PATHS)[number];

// Common given names and stock closing lines recur in real content, so a single equal value proves nothing.
const NAME_PAIRS: readonly (readonly [SamplePath, SamplePath])[] = [
  ["couple.groom.name", "couple.bride.name"],
  ["couple.groom.fullName", "couple.bride.fullName"],
];
const SHARE_PATHS: readonly SamplePath[] = ["share.title", "share.description"];

/** The `SAMPLE_PATHS` of `content` that equal `sample`'s values, with a name counting only as a groom and bride pair. */
function matchesOfTemplate(content: unknown, sample: unknown): Set<SamplePath> {
  const same = (p: SamplePath) => {
    const v = valueAtPath(content, p);
    return !isEmpty(v) && jsonEqual(valueAtPath(sample, p), v);
  };
  const out = new Set<SamplePath>(SAMPLE_PATHS.filter(same));
  for (const [g, b] of NAME_PAIRS) {
    if (!(out.has(g) && out.has(b))) {
      out.delete(g);
      out.delete(b);
    }
  }
  return out;
}

/**
 * The `SAMPLE_PATHS` whose value in `content` is still a template's sample value, judged per template: names count
 * as a groom and bride pair, and families, message, closing and gift accounts only when the draft also matches that
 * template elsewhere, so a stock phrase kept on purpose never flags.
 */
export function sampleLeftovers(content: unknown): SamplePath[] {
  const flagged = new Set<SamplePath>();
  for (const meta of listTemplates()) {
    const sample = getTemplate(meta.id)?.sample;
    if (sample === undefined) continue;
    const matches = matchesOfTemplate(content, sample);
    for (const p of matches) {
      const standalone = NAME_PAIRS.some((pair) => pair.includes(p)) || SHARE_PATHS.includes(p);
      // Share text is derived at render and rarely edited, so it proves nothing about the rest of the draft.
      const evidence = [...matches].some((o) => o !== p && !SHARE_PATHS.includes(o));
      if (standalone || evidence) flagged.add(p);
    }
  }
  return SAMPLE_PATHS.filter((p) => flagged.has(p));
}

// The registry is static for the life of the process.
let imageValuesMemo: Set<string> | null = null;

/**
 * Asset paths (`assets/...`) used by any registered template's sample content. Derived from the registry so a
 * re-vendored template needs no list here; a couple's own images are uploaded files or absolute URLs.
 */
export function sampleImageValues(): Set<string> {
  if (imageValuesMemo) return imageValuesMemo;
  const out = new Set<string>();
  const walk = (v: unknown) => {
    if (typeof v === "string") {
      if (v.startsWith("assets/")) out.add(v);
    } else if (typeof v === "object" && v !== null) {
      for (const child of Object.values(v)) walk(child);
    }
  };
  for (const meta of listTemplates()) walk(getTemplate(meta.id)?.sample);
  imageValuesMemo = out;
  return out;
}

/** Dotted content paths (`share.image`, `gallery.1.image`) whose value is still a template's sample asset. */
export function sampleImageLeftovers(content: unknown): string[] {
  const samples = sampleImageValues();
  const out: string[] = [];
  const walk = (v: unknown, path: string) => {
    if (typeof v === "string") {
      if (samples.has(v)) out.push(path);
    } else if (typeof v === "object" && v !== null) {
      for (const [k, child] of Object.entries(v)) walk(child, path === "" ? k : `${path}.${k}`);
    }
  };
  walk(content, "");
  return out;
}

type Market = "vn" | "jp";
type ShareEvent = { kind: string; startsAt: Date };

const DEFAULT_TZ: Record<Market, string> = { vn: "Asia/Ho_Chi_Minh", jp: "Asia/Tokyo" };

// Share wording is invitation content in the market's language, not app UI text, like SIDE_LABELS in module.ts.
const SHARE_TEXT = {
  vn: {
    title: (g: string, b: string) => `${g} & ${b} báo hỷ`,
    withDate: (d: { year: number; month: number; day: number }) =>
      `Trân trọng kính mời bạn đến dự lễ cưới ngày ${String(d.day).padStart(2, "0")}/${String(d.month).padStart(2, "0")}/${d.year}`,
    noDate: "Trân trọng kính mời bạn đến dự lễ cưới của chúng tôi",
  },
  jp: {
    title: (g: string, b: string) => `${g}と${b} 結婚式のご案内`,
    withDate: (d: { year: number; month: number; day: number }) => `${d.year}年${d.month}月${d.day}日 結婚式のご案内です`,
    noDate: "結婚式のご案内です",
  },
} as const;

const nameOf = (content: unknown, side: "groom" | "bride"): string => {
  const v = valueAtPath(content, `couple.${side}.name`);
  return typeof v === "string" ? v.trim() : "";
};

/** True when render derives `share.title` itself: both couple names are set. */
export function derivesShareTitle(content: unknown): boolean {
  return nameOf(content, "groom") !== "" && nameOf(content, "bride") !== "";
}

/**
 * Share title and description built from the couple's names and the main event's date. The title is "" when a
 * name is missing, so the caller keeps whatever text it has.
 */
export function deriveShare(
  content: unknown,
  events: ShareEvent[],
  market: Market,
  timeZone: string = DEFAULT_TZ[market],
): { title: string; description: string } {
  const text = SHARE_TEXT[market];
  const groom = nameOf(content, "groom");
  const bride = nameOf(content, "bride");
  const sorted = [...events].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const main = sorted.find((e) => MAIN_RECEPTION_KINDS.has(e.kind)) ?? sorted[0];
  return {
    title: !derivesShareTitle(content) ? "" : text.title(groom, bride).slice(0, 90),
    description: main === undefined ? text.noDate : text.withDate(localParts(main.startsAt, timeZone)),
  };
}
