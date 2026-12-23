import { DEMO_JP, DEMO_RSVP_GUESTS, DEMO_TENANT_SLUGS, DEMO_VN, type DemoDataset } from "@app/module-wedding/demo";
import type { Guest } from "@app/module-wedding";
import { DemoRefusal, demoMode } from "./demo-mode";

/** The role every visitor gets: it edits the draft, guests, budget, gifts and schedule, and cannot publish or administer. */
export const DEMO_ROLE = "member";

const entry = (data: DemoDataset) => ({
  tenantSlug: DEMO_TENANT_SLUGS[data.market],
  invitationPath: `/i/${data.slug}`,
  rsvpPath: `/g/${data.tokenOf(DEMO_RSVP_GUESTS[data.market])}#rsvp`,
});

/** The sample weddings a visitor may enter. */
export const DEMO_MARKETS = { vn: entry(DEMO_VN), jp: entry(DEMO_JP) };
export type DemoMarket = keyof typeof DEMO_MARKETS;

export function isDemoMarket(v: unknown): v is DemoMarket {
  return typeof v === "string" && Object.hasOwn(DEMO_MARKETS, v);
}

const SEEDED = new Map([DEMO_VN, DEMO_JP].flatMap((d) => d.guests.map((g) => [d.tokenOf(g.key), g] as const)));
const SAMPLE_TOKENS = new Set([DEMO_VN, DEMO_JP].map((d) => d.tokenOf(DEMO_RSVP_GUESTS[d.market])));

/**
 * /demo links to one guest's RSVP page, so a visitor must not be able to break it for the others. Dropping an
 * invitation deletes the guest's answer to it, which would empty the RSVP dashboard.
 */
export function assertDemoGuestUpdate(guest: { token?: string; eventIds: string[] }, eventIds: string[]): void {
  if (guest.token !== undefined && SAMPLE_TOKENS.has(guest.token)) throw new DemoRefusal("sampleGuest");
  if (guest.eventIds.some((id) => !eventIds.includes(id))) throw new DemoRefusal("keepEvents");
}

/**
 * The guest as the public `/g/<token>` page may show them. Visitors of a demo edit guests, and that page is public:
 * it shows the seeded name, or `fallbackName` for a guest a visitor added, and never a custom greeting.
 */
export function publicGuest(guest: Guest, fallbackName: string): Guest {
  if (!demoMode()) return guest;
  const seeded = SEEDED.get(guest.token);
  return {
    ...guest,
    displayName: seeded?.displayName ?? fallbackName,
    honorific: seeded?.honorific ?? "",
    greetingOverride: null,
  };
}

// The renderer accepts `http:/host` and `http:host`, which a browser opens like `http://host`. Browsers skip control characters inside a scheme.
const EXTERNAL = /:\/\/|^\s*[\\/]{2}|^\s*(?:https?|data|javascript|mailto|tel):/i;
const CONTROL = /[\u0000-\u001f\u007f]/g;

function externalLinks(node: unknown, out: Set<string> = new Set()): Set<string> {
  if (typeof node === "string") {
    if (EXTERNAL.test(node.replace(CONTROL, ""))) out.add(node);
  } else if (typeof node === "object" && node !== null) {
    for (const value of Object.values(node)) externalLinks(value, out);
  }
  return out;
}

/**
 * The draft a demo visitor may store: the gift account stays as it is stored, and a link that is not in the draft yet
 * is refused, because every other visitor opens the same preview.
 */
export function demoDraft(next: Record<string, unknown>, stored: unknown): Record<string, unknown> {
  if (!demoMode()) return next;
  const rest = { ...next };
  delete rest.gift;
  const gift = typeof stored === "object" && stored !== null ? (stored as { gift?: unknown }).gift : undefined;
  const known = externalLinks(stored);
  for (const link of externalLinks(rest)) if (!known.has(link)) throw new DemoRefusal("links");
  return gift === undefined ? rest : { ...rest, gift };
}
