import { and, asc, eq, gt, isNull, schema, sql, type Db } from "@app/db";
import { NotFoundError, ValidationError, assertCan, audit, type DbOrTx, type TenantContext } from "@app/core";
import { todayIn } from "@app/shared/dates";
import { isLocale, type Locale } from "@app/shared/locale";
import { eventLabel, type WeddingEvent } from "./events.js";
import { isUuid, text, throwIfAny, type Issue } from "./input.js";
import { liveGuestByToken } from "./guests.js";
import { RSVP_RECEIVED, weddingMailTemplates } from "./mail.js";

export type RsvpAnswerInput = { eventId: string; attending: boolean; adults: number; children: number; dietary?: string };

export type RsvpInput = {
  answers: RsvpAnswerInput[];
  message?: string;
  contact?: string;
  furigana?: string;
  postalCode?: string;
  address?: string;
};

export type RsvpSummaryRow = {
  eventId: string;
  attending: number;
  declined: number;
  pending: number;
  adults: number;
  children: number;
};

const r = schema.rsvpResponses;
const a = schema.rsvpEventAnswers;
const ge = schema.guestEvents;
const ev = schema.weddingEvents;
const MAX_ANSWERS = 50;
/** RSVP mails one workspace gets per rolling 24 h when the limit is on: a stranger's guests must not spend the mail quota. */
export const RSVP_MAILS_PER_DAY = 100;

type CleanAnswer = { eventId: string; attending: boolean; adults: number; children: number; dietary: string | null };

const isCount = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0;

/**
 * Records a guest's answers (upsert, one row per invited event) before the deadline. The token is the
 * only credential: an unknown, revoked or not-live token is NotFound. With `mailDomain` set, each active
 * admin of the tenant gets a `wedding.rsvpReceived` mail in the wedding's default locale, enqueued in
 * the same transaction; `baseUrl` builds the dashboard link in it. With `capMail`, mails past
 * RSVP_MAILS_PER_DAY are dropped and `cappedTenantId` is set; the answer is saved all the same.
 */
export async function submitRsvp(
  db: Db,
  token: string,
  input: RsvpInput,
  opts: { now: Date; mailDomain: string | null; baseUrl: string; capMail?: boolean },
): Promise<{ guestId: string; updatedAt: Date; cappedTenantId?: string }> {
  return db.transaction(async (tx) => {
    const found = await liveGuestByToken(tx, token, { lock: true });
    if (!found) throw new NotFoundError("guest");
    const { guest, wedding } = found;
    const tenantId = guest.tenantId;

    if (wedding.rsvpDeadline !== null) {
      const [tenant] = await tx
        .select({ timezone: schema.tenants.timezone })
        .from(schema.tenants)
        .where(eq(schema.tenants.id, tenantId));
      // Open through the whole deadline day in the tenant's zone; ISO dates compare as strings.
      if (todayIn(tenant!.timezone, opts.now) > wedding.rsvpDeadline) {
        throw new ValidationError([{ path: "deadline", message: "closed" }]);
      }
    }

    const invited = await tx
      .select({ event: ev })
      .from(ge)
      .innerJoin(ev, and(eq(ev.tenantId, ge.tenantId), eq(ev.id, ge.eventId)))
      .where(and(eq(ge.tenantId, tenantId), eq(ge.guestId, guest.id)))
      .orderBy(asc(ev.sort), asc(ev.startsAt), asc(ev.id));
    const events = new Map(invited.map((i) => [i.event.id, i.event]));

    const issues: Issue[] = [];
    const answers: CleanAnswer[] = [];
    if (!Array.isArray(input.answers) || input.answers.length > MAX_ANSWERS) {
      issues.push({ path: "answers", message: "invalid" });
    } else {
      const seen = new Set<string>();
      input.answers.forEach((ans, i) => {
        const at = `answers.${i}`;
        const event = isUuid(ans?.eventId) ? events.get(ans.eventId) : undefined;
        if (!event || !event.rsvpEnabled) issues.push({ path: `${at}.eventId`, message: "not_invited" });
        else if (seen.has(event.id)) issues.push({ path: `${at}.eventId`, message: "duplicate" });
        if (event) seen.add(event.id);
        if (typeof ans?.attending !== "boolean") {
          issues.push({ path: `${at}.attending`, message: "invalid" });
          return;
        }
        let adults = 0;
        let children = 0;
        if (ans.attending) {
          if (!isCount(ans.adults) || !isCount(ans.children) || ans.adults + ans.children > guest.partyCap) {
            issues.push({ path: at, message: "too_many" });
          } else if (ans.adults + ans.children === 0) {
            issues.push({ path: at, message: "too_few" });
          }
          adults = ans.adults;
          children = ans.children;
        }
        const dietary = ans.attending ? text(issues, `${at}.dietary`, ans.dietary, 500) : null;
        if (event) answers.push({ eventId: event.id, attending: ans.attending, adults, children, dietary });
      });
    }
    const message = text(issues, "message", input.message, 2000);
    const contact = text(issues, "contact", input.contact, 200);
    const furigana = text(issues, "furigana", input.furigana, 200);
    const postalCode = text(issues, "postalCode", input.postalCode, 20);
    const address = text(issues, "address", input.address, 500);
    throwIfAny(issues);

    const now = opts.now;
    const fields = { message, contact, furigana, postalCode, address, updatedAt: now };
    await tx
      .insert(r)
      .values({ tenantId, guestId: guest.id, submittedAt: now, ...fields })
      .onConflictDoUpdate({ target: r.guestId, set: fields });
    for (const ans of answers) {
      const set = { attending: ans.attending, adults: ans.adults, children: ans.children, dietary: ans.dietary, updatedAt: now };
      await tx
        .insert(a)
        .values({ tenantId, guestId: guest.id, eventId: ans.eventId, ...set })
        .onConflictDoUpdate({ target: [a.guestId, a.eventId], set });
    }
    await audit(tx, { tenantId, userId: null }, { action: "rsvp.submit", targetType: "guest", targetId: guest.id });

    let capped = false;
    if (opts.mailDomain !== null) {
      const locale: Locale = isLocale(wedding.defaultLocale) ? wedding.defaultLocale : "vi";
      capped = await mailAdmins(tx, {
        limit: opts.capMail ? await rsvpMailsLeft(tx, tenantId) : Infinity,
        tenantId,
        locale,
        mailDomain: opts.mailDomain,
        dedupeBase: `rsvp:${guest.id}:${now.toISOString()}`,
        vars: {
          guestName: guest.displayName,
          weddingTitle: wedding.title,
          summary: summaryText(locale, answers, events, message),
          rsvpUrl: `${opts.baseUrl.replace(/\/+$/, "")}/rsvp`,
        },
      });
    }
    return { guestId: guest.id, updatedAt: now, ...(capped ? { cappedTenantId: tenantId } : {}) };
  });
}

function summaryText(
  locale: Locale,
  answers: CleanAnswer[],
  events: Map<string, WeddingEvent>,
  message: string | null,
): string {
  const lines = answers.map((ans) => {
    const label = eventLabel(events.get(ans.eventId)!, locale);
    if (locale === "ja") {
      return ans.attending
        ? `${label}: ご出席（大人${ans.adults}名、子ども${ans.children}名）`
        : `${label}: ご欠席`;
    }
    return ans.attending
      ? `${label}: tham dự, ${ans.adults} người lớn, ${ans.children} trẻ em`
      : `${label}: không tham dự`;
  });
  if (message !== null) lines.push(locale === "ja" ? `メッセージ: ${message}` : `Lời nhắn: ${message}`);
  return lines.join("\n");
}

// Counted without a lock: simultaneous answers can overshoot by a few mails, which costs less than making one wait
// or fail. The database clock, because it also stamps created_at.
async function rsvpMailsLeft(tx: DbOrTx, tenantId: string): Promise<number> {
  const o = schema.emailOutbox;
  const [row] = await tx
    .select({ n: sql<number>`count(*)`.mapWith(Number) })
    .from(o)
    .where(and(eq(o.tenantId, tenantId), eq(o.kind, RSVP_RECEIVED), gt(o.createdAt, sql`now() - interval '24 hours'`)));
  return Math.max(0, RSVP_MAILS_PER_DAY - (row?.n ?? 0));
}

/** True when the limit kept a mail from some admin. */
async function mailAdmins(
  tx: DbOrTx,
  m: {
    tenantId: string;
    locale: Locale;
    mailDomain: string;
    dedupeBase: string;
    vars: Record<string, string>;
    limit: number;
  },
): Promise<boolean> {
  const admins = await tx
    .select({ userId: schema.user.id, email: schema.user.email })
    .from(schema.memberships)
    .innerJoin(schema.user, eq(schema.user.id, schema.memberships.userId))
    .where(
      and(
        eq(schema.memberships.tenantId, m.tenantId),
        eq(schema.memberships.role, "admin"),
        isNull(schema.memberships.disabledAt),
      ),
    );
  const templates = weddingMailTemplates();
  for (const admin of admins.slice(0, m.limit)) {
    // The outbox dedupes per (tenant, key), so the key carries the admin or only the first would be queued.
    await templates.send(tx, {
      tenantId: m.tenantId,
      key: RSVP_RECEIVED,
      to: admin.email,
      dedupeKey: `${m.dedupeBase}:${admin.userId}`,
      mailDomain: m.mailDomain,
      locale: m.locale,
      vars: m.vars,
    });
  }
  return admins.length > m.limit;
}

/** Per RSVP-enabled event in display order (the others cannot be answered): invited non-revoked guests by answer; head counts sum attending answers. */
export async function rsvpSummary(ctx: TenantContext): Promise<RsvpSummaryRow[]> {
  assertCan(ctx, "rsvp.read");
  const g = schema.guests;
  const events = await ctx.db
    .select({ id: ev.id })
    .from(ev)
    .where(and(eq(ev.tenantId, ctx.tenantId), eq(ev.rsvpEnabled, true)))
    .orderBy(asc(ev.sort), asc(ev.startsAt), asc(ev.id));
  const rows = await ctx.db
    .select({ eventId: ge.eventId, attending: a.attending, adults: a.adults, children: a.children })
    .from(ge)
    .innerJoin(g, and(eq(g.tenantId, ge.tenantId), eq(g.id, ge.guestId)))
    .leftJoin(a, and(eq(a.tenantId, ge.tenantId), eq(a.guestId, ge.guestId), eq(a.eventId, ge.eventId)))
    .where(and(eq(ge.tenantId, ctx.tenantId), isNull(g.revokedAt)));
  const byEvent = new Map<string, RsvpSummaryRow>(
    events.map((e) => [e.id, { eventId: e.id, attending: 0, declined: 0, pending: 0, adults: 0, children: 0 }]),
  );
  for (const row of rows) {
    const s = byEvent.get(row.eventId);
    if (!s) continue;
    if (row.attending === null) s.pending++;
    else if (row.attending) {
      s.attending++;
      s.adults += row.adults ?? 0;
      s.children += row.children ?? 0;
    } else s.declined++;
  }
  return [...byEvent.values()];
}

/** Guest id to the event ids they have answered; guests with no answer are absent. */
export async function rsvpAnsweredEvents(ctx: TenantContext): Promise<Map<string, string[]>> {
  assertCan(ctx, "rsvp.read");
  const rows = await ctx.db
    .select({ guestId: a.guestId, eventId: a.eventId })
    .from(a)
    .where(eq(a.tenantId, ctx.tenantId));
  const out = new Map<string, string[]>();
  for (const row of rows) out.set(row.guestId, [...(out.get(row.guestId) ?? []), row.eventId]);
  return out;
}

export type GuestRsvpStatus = "pending" | "attending" | "declined";

/** Per guest id: attending when any event is accepted, declined when answers exist and none is, else pending. */
export async function guestRsvpStatuses(ctx: TenantContext): Promise<Map<string, GuestRsvpStatus>> {
  assertCan(ctx, "rsvp.read");
  const rows = await ctx.db
    .select({ guestId: a.guestId, attending: a.attending })
    .from(a)
    .where(eq(a.tenantId, ctx.tenantId));
  const out = new Map<string, GuestRsvpStatus>();
  for (const row of rows) {
    if (row.attending) out.set(row.guestId, "attending");
    else if (!out.has(row.guestId)) out.set(row.guestId, "declined");
  }
  return out;
}
