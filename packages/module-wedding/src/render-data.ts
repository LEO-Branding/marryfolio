import { formatAmLich, rokuyo, toLunar, yearCanChi } from "@app/calendar";
import { UI_RSVP_KEYS, type RenderData, type RenderEvent, type UiRsvpKey } from "@app/invitation-templates";
import { todayIn } from "@app/shared/dates";
import { isLocale, type Locale } from "@app/shared/locale";
import { stripInjected } from "./draft.js";
import { formatDateLabel, formatEventDisplay, localParts } from "./event-format.js";
import { EVENT_KIND_LABELS, type EventKind, type WeddingEvent } from "./events.js";
import { composeGreeting } from "./greeting.js";
import type { Guest } from "./guests.js";
import { deriveShare, isSampleValue } from "./sample-text.js";
import type { Wedding } from "./weddings.js";

export type RenderDataInput = {
  wedding: Wedding;
  /** The template being rendered: the draft's for the preview, the published one on public pages. */
  templateId: string;
  events: WeddingEvent[];
  /** Draft or published content; app-injected keys in it are ignored. */
  content: object;
  /** `tenants.timezone`. */
  timeZone: string;
  /** The guest's (or viewer's) UI locale: only `ui.rsvp` and `rsvp.statusMessage` follow it. */
  locale: Locale;
  guest: Guest | null;
  rsvp: { submitted: boolean; status: "ok" | "closed" | "invalid" | null };
  rsvpAction: string | null;
  /** Form chrome in `locale`; must carry every key of `UI_RSVP_KEYS`. */
  ui: { rsvp: Record<string, string> };
  now: Date;
  /** The guest's VietQR payload for `gift.qr`; default `""` (no QR). */
  giftQr?: string;
  /** The template's second wording language; events then carry `alt` in it. Default null: no `alt` key at all. */
  secondaryLocale?: Locale | null;
};

// Vietnamese âm lịch is computed for UTC+7 regardless of where the wedding's tenant clock is.
const VN_OFFSET_HOURS = 7;

function uiRsvp(raw: Record<string, string>): Record<UiRsvpKey, string> {
  const missing = UI_RSVP_KEYS.filter((k) => typeof raw[k] !== "string");
  if (missing.length > 0) throw new Error(`ui.rsvp is missing ${missing.join(", ")}`);
  return Object.fromEntries(UI_RSVP_KEYS.map((k) => [k, raw[k]!])) as Record<UiRsvpKey, string>;
}

/** `compute()`, or null when the date is outside the calendar tables (1900–2100): a public page must not 500. */
function inCalendarRange<T>(compute: () => T): T | null {
  try {
    return compute();
  } catch (err) {
    if (err instanceof RangeError) return null;
    throw err;
  }
}

function renderEvent(
  e: WeddingEvent,
  wedding: Wedding,
  contentLocale: Locale,
  timeZone: string,
  secondaryLocale: Locale | null,
): RenderEvent {
  const kind = e.kind as EventKind;
  const kindLabel = EVENT_KIND_LABELS[contentLocale][kind] ?? e.kind;
  const { year, month, day } = localParts(e.startsAt, timeZone);
  let lunar: RenderEvent["lunar"] = null;
  if (wedding.market === "vn") {
    const l = inCalendarRange(() => toLunar(year, month, day, VN_OFFSET_HOURS));
    lunar =
      l === null
        ? null
        : {
            day: String(l.day),
            month: String(l.month),
            yearName: yearCanChi(l.year),
            leap: l.leap,
            label: `${formatAmLich(l)} (âm lịch)`,
          };
  }
  const out: RenderEvent = {
    id: e.id,
    kind,
    kindLabel,
    title: e.title.trim() || kindLabel,
    startsAt: e.startsAt.toISOString(),
    doorsAt: e.doorsAt?.toISOString() ?? null,
    venueName: e.venueName,
    address: e.address,
    mapUrl: e.mapUrl ?? "",
    notes: e.notes ?? "",
    rsvpEnabled: e.rsvpEnabled,
    display: formatEventDisplay(e, contentLocale, timeZone),
    lunar,
    rokuyo: wedding.market === "jp" ? inCalendarRange(() => rokuyo(year, month, day)) : null,
  };
  if (secondaryLocale !== null && secondaryLocale !== contentLocale) {
    out.alt = {
      locale: secondaryLocale,
      kindLabel: EVENT_KIND_LABELS[secondaryLocale][kind] ?? e.kind,
      display: formatEventDisplay(e, secondaryLocale, timeZone),
    };
  }
  return out;
}

/**
 * `content` with `share.title` / `share.description` derived from the couple and the main event when they are
 * empty or still a template's sample text. Render-time only: the stored draft keeps what the couple typed.
 */
function withDerivedShare(
  content: Record<string, unknown>,
  events: WeddingEvent[],
  market: "vn" | "jp",
  timeZone: string,
): Record<string, unknown> {
  const share = content.share;
  if (share === null || typeof share !== "object" || Array.isArray(share)) return content;
  const own = share as Record<string, unknown>;
  const derived = deriveShare(content, events, market, timeZone);
  const stale = (key: "title" | "description") =>
    own[key] === undefined || own[key] === "" || isSampleValue(`share.${key}`, own[key]);
  // Without both names the title would be generic, so it stays; the description does not depend on the names.
  const title = derived.title !== "" && stale("title") ? derived.title : own.title;
  const description = stale("description") ? derived.description : own.description;
  return { ...content, share: { ...own, title, description } };
}

/** The invitation's wording language: `content.locale`, else the wedding's default, else `vi`. */
export function contentLocaleOf(content: unknown, wedding: Pick<Wedding, "defaultLocale">): Locale {
  const stored = content !== null && typeof content === "object" ? (content as { locale?: unknown }).locale : undefined;
  if (isLocale(stored)) return stored;
  return isLocale(wedding.defaultLocale) ? wedding.defaultLocale : "vi";
}

/**
 * The app-injected render root for `renderInvitation` (the renderer itself adds `template`). Invitation wording
 * (event display strings, kind and start labels, lunar label, guest greeting) is in the content's own locale so
 * the invitation reads in one language; only the RSVP form chrome and status message follow `input.locale`.
 */
export function buildRenderData(input: RenderDataInput): RenderData {
  const { wedding, timeZone, locale } = input;
  const content = withDerivedShare(stripInjected(input.content), input.events, wedding.market === "jp" ? "jp" : "vn", timeZone);
  const contentLocale = contentLocaleOf(content, wedding);
  const ui = uiRsvp(input.ui.rsvp);
  const deadline = wedding.rsvpDeadline;
  const status = input.rsvp.status;
  return {
    content,
    events: input.events.map((e) => renderEvent(e, wedding, contentLocale, timeZone, input.secondaryLocale ?? null)),
    rsvp: {
      enabled: input.events.some((e) => e.rsvpEnabled),
      askAddress: wedding.rsvpAskAddress,
      deadline,
      // Shown next to ui.rsvp.deadline, so it is in the same (UI) locale.
      deadlineLabel: deadline === null ? null : formatDateLabel(deadline, locale),
      // Open through the deadline's whole day in the tenant's time zone.
      closed: deadline !== null && todayIn(timeZone, input.now) > deadline,
      submitted: input.rsvp.submitted,
      status,
      statusMessage: status === "ok" ? ui.thanks : status === null ? null : ui[status],
    },
    guest:
      input.guest === null
        ? null
        : {
            name: input.guest.displayName,
            greeting: composeGreeting(
              contentLocale,
              input.guest.honorific,
              input.guest.displayName,
              input.guest.greetingOverride,
            ),
            partyCap: input.guest.partyCap,
          },
    ui: { rsvp: ui },
    rsvpAction: input.rsvpAction,
    baseHref: `/t/${input.templateId}/`,
    giftQr: input.giftQr ?? "",
  };
}
