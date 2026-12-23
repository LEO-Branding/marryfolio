import { getTemplate, renderInvitation } from "@app/invitation-templates";
import { buildRenderData, type Wedding, type WeddingEvent } from "@app/module-wedding";
import type { Locale } from "@app/shared/locale";
import { messagesFor } from "@/lib/i18n";

export type PreviewInput = {
  wedding: Wedding;
  events: WeddingEvent[];
  timeZone: string;
  /** The viewer's UI locale (RSVP chrome only; the invitation reads in its content locale). */
  locale: Locale;
  now: Date;
};

/**
 * The couple's draft rendered as the public page would show it, minus the RSVP form (no guest). Uploaded images
 * go through the private, session-checked file route because a draft image is not public.
 */
export function renderPreview(input: PreviewInput): { status: 404 } | { status: 200; html: string } {
  const { wedding } = input;
  const tpl = wedding.templateId === null ? null : getTemplate(wedding.templateId);
  if (!tpl || wedding.content === null) return { status: 404 };
  const data = buildRenderData({
    wedding,
    templateId: tpl.id,
    events: input.events,
    content: wedding.content,
    timeZone: input.timeZone,
    locale: input.locale,
    guest: null,
    rsvp: { submitted: false, status: null },
    rsvpAction: null,
    ui: { rsvp: messagesFor(input.locale).public.rsvp },
    now: input.now,
    secondaryLocale: tpl.secondaryLocale,
  });
  const { html } = renderInvitation(tpl, data, { fileUrl: (id) => "/api/files/" + id + "?inline=1", pageHref: "/wedding/preview" });
  return { status: 200, html };
}
