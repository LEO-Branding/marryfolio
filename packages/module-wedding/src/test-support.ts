import { randomUUID } from "node:crypto";
import { CORE_ACTIONS, createPolicy, type Policy, type TenantContext } from "@app/core";
import { makeTenantCtx } from "@app/core/test";
import type { Db } from "@app/db";
import { createGuest, type GuestWithEvents } from "./guests.js";
import { upsertEvent, type WeddingEvent } from "./events.js";
import { WEDDING_ACTIONS } from "./module.js";
import { createWedding, publish, setTemplate, type Market, type Wedding } from "./weddings.js";

type Action = (typeof CORE_ACTIONS)[number] | (typeof WEDDING_ACTIONS)[number];
const cells = (v: boolean) =>
  Object.fromEntries([...CORE_ACTIONS, ...WEDDING_ACTIONS].map((a) => [a, v])) as Record<Action, boolean>;

// Mirrors app-config's MATRIX; module-wedding cannot import app-config (dependency cycle).
export const policy = createPolicy<"admin" | "member" | "viewer", Action>({
  roles: ["admin", "member", "viewer"],
  matrix: {
    admin: cells(true),
    member: {
      ...cells(false),
      "wedding.read": true,
      "wedding.write": true,
      "guests.read": true,
      "guests.write": true,
      "rsvp.read": true,
      "schedule.read": true,
      "schedule.write": true,
      "budget.read": true,
      "budget.write": true,
      "gifts.read": true,
      "gifts.write": true,
    },
    viewer: { ...cells(false), "wedding.read": true, "guests.read": true, "rsvp.read": true, "schedule.read": true },
  },
}) as Policy<string, string>;

export const uniqueSlug = () => `w-${randomUUID().slice(0, 8)}`;

export async function weddingCtx(
  db: Db,
  market: Market = "vn",
): Promise<{ admin: TenantContext; wedding: Wedding }> {
  const admin = await makeTenantCtx(db, policy, "admin");
  const wedding = await createWedding(admin, { market, slug: uniqueSlug(), title: "Đám cưới" });
  return { admin, wedding };
}

/** A published wedding with one RSVP-enabled event and one guest (party of 3) invited to it. */
export async function publishedWithGuest(
  db: Db,
  market: Market = "vn",
): Promise<{ admin: TenantContext; wedding: Wedding; event: WeddingEvent; guest: GuestWithEvents }> {
  const { admin } = await weddingCtx(db, market);
  const event = await upsertEvent(admin, {
    kind: market === "vn" ? "vn_tiec_cuoi" : "jp_hiroen",
    startsAt: new Date("2027-05-01T10:00:00Z"),
  });
  // setTemplate seeds a valid draft from the template sample.
  await setTemplate(admin, market === "vn" ? "vn-lich-son" : "jp-yui");
  const wedding = await publish(admin);
  const guest = await createGuest(admin, { displayName: "Lan", partyCap: 3, eventIds: [event.id] });
  return { admin, wedding, event, guest };
}
