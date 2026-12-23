export type Tone = "success" | "warning" | "destructive" | "info" | "muted";

// Whole percent for the ring's accessible name; mirrors ringGeometry's clamping so the announced value matches the drawing.
export function ringPercent(fraction: number): number {
  return Number.isFinite(fraction) ? Math.round(Math.min(1, Math.max(0, fraction)) * 100) : 0;
}

export function ringGeometry(fraction: number, radius: number): { circumference: number; dashOffset: number } {
  const circumference = 2 * Math.PI * radius;
  // NaN (e.g. 0 / 0 from an empty guest list) must render an empty ring, not an invalid SVG attribute.
  const f = Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0;
  return { circumference, dashOffset: circumference * (1 - f) };
}

// `revoked` is a guest-link state shown in the RSVP column, so it is a known status with no colour of its own.
const TONES = {
  rsvp: { attending: "success", declined: "destructive", pending: "warning", revoked: "muted" },
  gift: { confirmed: "success", needs_review: "warning", ignored: "muted" },
  match: { code: "success", suggested: "info", ambiguous: "warning", unknown_code: "destructive", none: "muted" },
} as const satisfies Record<string, Record<string, Tone>>;

export type StatusKind = keyof typeof TONES;
/** The statuses `toneFor` knows for a kind, derived from the map above so a typo fails to compile. */
export type StatusOf<K extends StatusKind> = keyof (typeof TONES)[K];

export function toneFor<K extends StatusKind>(kind: K, status: StatusOf<K>): Tone {
  return toneForRuntime(kind, status as string);
}

/** For a status that comes from data at runtime (a column value, a parsed row): anything unknown renders muted. */
export function toneForRuntime(kind: StatusKind, status: string): Tone {
  const tones: Record<string, Tone> = TONES[kind];
  return Object.hasOwn(tones, status) ? tones[status]! : "muted";
}

// Avatar letters: first and last word of a multi-word name; Array.from keeps surrogate pairs and CJK characters whole.
export function initials(name: string): string {
  const words = name.trim().split(/\s+/u).filter(Boolean);
  const first = words[0];
  if (first === undefined) return "";
  const head = (w: string) => Array.from(w)[0] ?? "";
  if (words.length === 1) return Array.from(first).slice(0, 2).join("").toUpperCase();
  return (head(first) + head(words[words.length - 1]!)).toUpperCase();
}
