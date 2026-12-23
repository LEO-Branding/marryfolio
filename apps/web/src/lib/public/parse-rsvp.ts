import type { RsvpAnswerInput, RsvpInput } from "@app/module-wedding";

// Limits for the JP address block; message, contact and dietary are length-checked by submitRsvp.
const MAX = { furigana: 100, postalCode: 16, address: 300 } as const;
const COUNT = /^\d{1,4}$/;

type Field = string | null | "file";

function field(form: FormData, name: string): Field {
  const v = form.get(name);
  if (v === null) return null;
  return typeof v === "string" ? v.trim() : "file";
}

/** A blank or missing count is 0; anything but digits (negative, fractional, exponent) is invalid. */
function count(v: Field): number | null {
  if (v === "file") return null;
  if (v === null || v === "") return 0;
  return COUNT.test(v) ? Number(v) : null;
}

/**
 * The template's RSVP form (spec "Templates and schema") as `submitRsvp` input. `attending=no` declines every
 * invited event; `yes` marks checked events attending with the counts and the rest declined. `invitedEventIds` are
 * the guest's RSVP-enabled events: a checkbox for any other id makes the whole form invalid.
 */
export function parseRsvpForm(form: FormData, invitedEventIds: string[]): { ok: true; input: RsvpInput } | { ok: false } {
  const attending = field(form, "attending");
  if (attending !== "yes" && attending !== "no") return { ok: false };

  const checked = new Set<string>();
  for (const v of form.getAll("events")) {
    if (typeof v !== "string" || !invitedEventIds.includes(v)) return { ok: false };
    checked.add(v);
  }

  const answers: RsvpAnswerInput[] = [];
  if (attending === "no") {
    for (const eventId of invitedEventIds) answers.push({ eventId, attending: false, adults: 0, children: 0 });
  } else {
    if (checked.size === 0) return { ok: false };
    const adults = count(field(form, "adults"));
    const children = count(field(form, "children"));
    if (adults === null || children === null) return { ok: false };
    const dietary = field(form, "dietary");
    if (dietary === "file") return { ok: false };
    for (const eventId of invitedEventIds) {
      if (!checked.has(eventId)) answers.push({ eventId, attending: false, adults: 0, children: 0 });
      else answers.push({ eventId, attending: true, adults, children, ...(dietary ? { dietary } : {}) });
    }
  }

  const input: RsvpInput = { answers };
  for (const name of ["message", "contact", "furigana", "postalCode", "address"] as const) {
    const v = field(form, name);
    if (v === "file") return { ok: false };
    if (!v) continue;
    if (name in MAX && Array.from(v).length > MAX[name as keyof typeof MAX]) return { ok: false };
    input[name] = v;
  }
  return { ok: true, input };
}
