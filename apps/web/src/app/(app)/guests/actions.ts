"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createGuest, getGuest, GUEST_SIDES, revokeGuest, rotateGuestToken, updateGuest } from "@app/module-wedding";
import { assignMissingInviteCodes } from "@app/module-wedding/gifts";
import { runAction, type ActionState, type RunOptions } from "@/lib/action";
import { appLocale } from "@/lib/app-locale";
import { assertDemoGuestUpdate } from "@/lib/demo";
import { demoMode } from "@/lib/demo-mode";
import { assertDemoRoom } from "@/lib/demo-rows";
import { guestLink } from "@/lib/guest-link";
import { translatorFor } from "@/lib/i18n";
import { env } from "@/lib/server";
import { weddingValidationState } from "@/lib/wedding-errors";

// Every action authorizes inside the module call (assertCan); a page hiding a control is not enforcement.

async function ui() {
  const locale = await appLocale();
  const t = translatorFor(locale, "guests");
  const invalid = translatorFor(locale, "wedding")("errors.invalid");
  const opts: RunOptions = { onValidationError: (err) => weddingValidationState(err, locale) };
  return { t, invalid, opts };
}

const revalidate = () => revalidatePath("/guests", "layout");

const optionalText = z.string().optional();

function fields(invalid: string) {
  return {
    displayName: z.string(),
    furigana: optionalText,
    honorific: optionalText,
    greetingOverride: optionalText,
    side: z.enum(GUEST_SIDES, { error: invalid }),
    groupLabel: optionalText,
    partyCap: z.coerce.number({ error: invalid }).int(invalid),
    locale: z
      .enum(["", "vi", "ja"], { error: invalid })
      .optional()
      .transform((v) => (v ? v : null)),
  };
}

// Checkboxes named `eventId`: one entry per ticked event, so the schema (Object.fromEntries) cannot see them.
const eventIdsOf = (formData: FormData) => formData.getAll("eventId").filter((v): v is string => typeof v === "string");

export async function createGuestAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { t, invalid, opts } = await ui();
  return runAction(
    z.object(fields(invalid)),
    formData,
    async (input, ctx) => {
      await assertDemoRoom(ctx, "guests");
      await createGuest(ctx, { ...input, eventIds: eventIdsOf(formData) });
      revalidate();
      return t("created");
    },
    { ...opts, demo: "open" },
  );
}

export async function updateGuestAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { t, invalid, opts } = await ui();
  return runAction(
    z.object({ ...fields(invalid), id: z.uuid() }),
    formData,
    async ({ id, ...input }, ctx) => {
      const eventIds = eventIdsOf(formData);
      if (demoMode()) assertDemoGuestUpdate(await getGuest(ctx, id), eventIds);
      await updateGuest(ctx, id, { ...input, eventIds });
      revalidate();
      return t("saved");
    },
    { ...opts, demo: "open" },
  );
}

export async function revokeGuestAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { t, opts } = await ui();
  return runAction(
    z.object({ id: z.uuid() }),
    formData,
    async ({ id }, ctx) => {
      await revokeGuest(ctx, id);
      revalidate();
      return t("revoked");
    },
    opts,
  );
}

export async function assignInviteCodesAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { t, opts } = await ui();
  return runAction(
    z.object({}),
    formData,
    async (_input, ctx) => {
      const count = await assignMissingInviteCodes(ctx);
      revalidate();
      return t("codesAssigned", { count });
    },
    { ...opts, demo: "open" },
  );
}

/** The new link rides in `notice`; the guest list shows it too after revalidation. */
export async function rotateGuestAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { t, opts } = await ui();
  return runAction(
    z.object({ id: z.uuid() }),
    formData,
    async ({ id }, ctx) => {
      const token = await rotateGuestToken(ctx, id);
      revalidate();
      return { message: t("rotated"), notice: guestLink(env.BETTER_AUTH_URL, token) };
    },
    opts,
  );
}
