// Reads for the unauthenticated routes (/i/<slug>, /g/<token>, /api/public/files/<id>): no tenant context, so every
// query here is scoped by what the URL proves (a live wedding's slug, a live guest token, a file's own tenant).
import { and, asc, eq, isNotNull, isNull, schema, type Db } from "@app/db";
import type { WeddingEvent } from "./events.js";
import { findGuestByToken, type Guest } from "./guests.js";
import { SLUG_RE, type Wedding } from "./weddings.js";

export type PublicInvitation = { wedding: Wedding; events: WeddingEvent[]; timeZone: string };
export type GuestInvitation = PublicInvitation & { guest: Guest; submitted: boolean };

const t = schema.tenants;
const w = schema.weddings;
const ev = schema.weddingEvents;
const ge = schema.guestEvents;
const eventOrder = [asc(ev.sort), asc(ev.startsAt), asc(ev.id)];

async function tenantTimeZone(db: Db, tenantId: string): Promise<string> {
  const [row] = await db.select({ timezone: t.timezone }).from(t).where(eq(t.id, tenantId));
  return row!.timezone;
}

/**
 * A live wedding by its public slug with the events every visitor may see (family-only ones excluded); else
 * null, also for a suspended workspace.
 */
export async function findPublishedBySlug(db: Db, slug: string): Promise<PublicInvitation | null> {
  if (typeof slug !== "string" || !SLUG_RE.test(slug)) return null;
  const [row] = await db
    .select({ wedding: w })
    .from(w)
    .innerJoin(t, eq(t.id, w.tenantId))
    .where(and(eq(w.slug, slug), isNotNull(w.publishedAt), isNull(w.unpublishedAt), isNull(t.suspendedAt)));
  if (!row) return null;
  const { wedding } = row;
  const events = await db
    .select()
    .from(ev)
    .where(and(eq(ev.tenantId, wedding.tenantId), eq(ev.weddingId, wedding.id), eq(ev.familyOnly, false)))
    .orderBy(...eventOrder);
  return { wedding, events, timeZone: await tenantTimeZone(db, wedding.tenantId) };
}

/**
 * A live guest token with the events that guest is invited to (family-only included) and whether they have
 * answered before; null for an unknown or revoked token or a wedding that is not live.
 */
export async function findGuestInvitation(db: Db, token: string): Promise<GuestInvitation | null> {
  const found = await findGuestByToken(db, token);
  if (!found) return null;
  const { guest, wedding } = found;
  const rows = await db
    .select({ event: ev })
    .from(ge)
    .innerJoin(ev, and(eq(ev.tenantId, ge.tenantId), eq(ev.id, ge.eventId)))
    .where(and(eq(ge.tenantId, guest.tenantId), eq(ge.guestId, guest.id)))
    .orderBy(...eventOrder);
  const [response] = await db
    .select({ id: schema.rsvpResponses.guestId })
    .from(schema.rsvpResponses)
    .where(and(eq(schema.rsvpResponses.tenantId, guest.tenantId), eq(schema.rsvpResponses.guestId, guest.id)));
  return {
    guest,
    wedding,
    events: rows.map((r) => r.event),
    timeZone: await tenantTimeZone(db, guest.tenantId),
    submitted: response !== undefined,
  };
}

function referencesFile(node: unknown, fileId: string): boolean {
  if (Array.isArray(node)) return node.some((item) => referencesFile(item, fileId));
  if (node === null || typeof node !== "object") return false;
  if (Object.hasOwn(node, "fileId") && (node as { fileId: unknown }).fileId === fileId) return true;
  return Object.values(node).some((value) => referencesFile(value, fileId));
}

/**
 * The public file gate: a `wedding.image` referenced as `{ fileId }` in the published content of a live wedding of
 * the file's own tenant, which must not be suspended. `saveContent` does not check that a fileId belongs to the tenant, so this is what keeps
 * another tenant's private file private.
 */
export async function isPublishedWeddingImage(
  db: Db,
  file: { id: string; tenantId: string; purpose: string },
): Promise<boolean> {
  if (file.purpose !== "wedding.image") return false;
  const [wedding] = await db
    .select({ content: w.publishedContent })
    .from(w)
    .innerJoin(t, eq(t.id, w.tenantId))
    .where(and(eq(w.tenantId, file.tenantId), isNotNull(w.publishedAt), isNull(w.unpublishedAt), isNull(t.suspendedAt)));
  return wedding !== undefined && referencesFile(wedding.content, file.id);
}
