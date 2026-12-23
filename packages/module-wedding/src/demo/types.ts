import type { EventKind } from "../events.js";

export type Side = "groom" | "bride" | "both";

export type DemoScheduleItem = {
  /** ISO timestamp with the market's UTC offset. */
  at: string;
  title: string;
  owners?: string;
  side?: Side;
  auspiciousNote?: string;
};

export type DemoGuest = {
  key: string;
  displayName: string;
  furigana?: string;
  honorific: string;
  side: Side;
  groupLabel: string;
  partyCap: number;
  locale: "vi" | "ja" | null;
  /** A number is "yes N seats", "no" is a decline, null is not answered yet. */
  answer: number | "no" | null;
  /** The note the guest left with the RSVP. */
  message?: string;
  /** Japanese 主賓 only: the postal-card replacement the guest would fill in. */
  address?: { furigana: string; postalCode: string; address: string };
};

export type DemoEvent = {
  key: string;
  kind: EventKind;
  title?: string;
  startsAt: string;
  doorsAt?: string;
  venueName: string;
  address?: string;
  notes?: string;
  familyOnly: boolean;
  rsvpEnabled: boolean;
  /** The seed writes RSVP answers for this event. Not every RSVP-enabled event has them: the 二次会 stays open. */
  seedAnswers: boolean;
  invite: (g: DemoGuest) => boolean;
  schedule: DemoScheduleItem[];
};

export type DemoBudgetRow = {
  category: string;
  title: string;
  side: Side;
  estimate: number;
  actual: number | null;
  paid: number;
  vendor?: string;
  /** YYYY-MM-DD */
  due: string | null;
  notes?: string;
};

/**
 * The couple's own invitation text, laid over the template sample the draft starts from, so the editor's
 * sample-leftover check finds nothing and the live demo shows no "sample text left" warning (seed.int.test.ts pins
 * it). The share title and description are derived from these names and the events at seed time.
 */
export type DemoContent = {
  /** Merged into the sample's groom and bride. */
  couple: Record<"groom" | "bride", { name: string; fullName: string; reading?: string }>;
  message: { title: string; body: string };
  closing: string;
  /** Japanese invitation letter: the seasonal greeting and the date line, when they must follow the seeding date. */
  letter?: { season: string; dateline: string };
};

export type DemoDataset = {
  market: "vn" | "jp";
  slug: string;
  title: string;
  templateId: string;
  content: DemoContent;
  /** The Saturday of the wedding, YYYY-MM-DD: what a shifted demo is measured from. */
  weddingDay: string;
  events: DemoEvent[];
  guests: DemoGuest[];
  budget: DemoBudgetRow[];
  /** Fixed 43-char guest token so a reviewer and the e2e scenario open the same links on every seeded stack. */
  tokenOf: (key: string) => string;
};

/** `<date>T<hh:mm>:00<offset>`: a run-of-show line takes its day from the event and its time from the line. */
export const isoAt = (date: string, hhmm: string, offset: string): string => `${date}T${hhmm}:00${offset}`;

/** A demo token is 43 chars of the base64url alphabet (what GUEST_TOKEN_RE accepts); too long a key is a bug. */
export function makeTokenOf(prefix: string): (key: string) => string {
  return (key) => {
    const head = `${prefix}${key}-`;
    if (head.length > 43) throw new Error(`demo token head too long (${head.length} > 43): ${head}`);
    return head.padEnd(43, "A");
  };
}
