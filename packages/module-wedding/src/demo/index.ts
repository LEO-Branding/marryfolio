import { DEMO_JP } from "./jp.js";
import { DEMO_VN } from "./vn.js";
import type { DemoDataset } from "./types.js";

export { DEMO_JP, DEMO_VN };
export { demoShiftDays, upcomingDataset } from "./upcoming.js";
export { DEMO_GIFT_VARS, GIFT_ACCOUNT_FORMATS, readDemoGiftAccount } from "./gift-env.js";

/**
 * Key of the transaction-level advisory lock (`pg_advisory_xact_lock`) that every transaction deleting or reseeding
 * the demo tenants takes first, so two of them never lock the same demo rows in different orders (deadlock 40P01).
 */
export const DEMO_SEED_LOCK_KEY = 7302024001;
export type { DemoBudgetRow, DemoDataset, DemoEvent, DemoGuest, DemoScheduleItem, Side } from "./types.js";

/** The demo tenants, and the accounts every one of them has: one user per role, shared by all visitors. */
export const DEMO_TENANT_SLUGS = { vn: "demo-vn", jp: "demo-jp" } as const satisfies Record<DemoDataset["market"], string>;
export const demoUserEmail = (role: string): string => `${role}@example.com`;

/** Guest keys (unanswered in the seed) whose personal link the public demo page offers for trying an RSVP. */
export const DEMO_RSVP_GUESTS = { vn: "tung", jp: "yamamoto" } as const satisfies Record<DemoDataset["market"], string>;

// Canonical form, so a differently cased spelling of a zone still matches; null for a name Intl rejects.
function canonicalZone(timezone: string): string | null {
  try {
    return new Intl.DateTimeFormat("en", { timeZone: timezone }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

const TOKYO = canonicalZone("Asia/Tokyo");

/** The demo dataset for a tenant's timezone: Tokyo gets the Japanese one, everything else the Vietnamese one. */
export function demoDatasetFor(timezone: string): DemoDataset {
  return canonicalZone(timezone) === TOKYO ? DEMO_JP : DEMO_VN;
}
