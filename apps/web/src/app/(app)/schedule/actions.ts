"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ConflictError, ValidationError } from "@app/core";
import { GUEST_SIDES } from "@app/module-wedding";
import { SCHEDULE_PRESETS, applySchedulePreset, deleteScheduleItem, upsertScheduleItem } from "@app/module-wedding/schedule";
import { runAction, type ActionState, type RunOptions } from "@/lib/action";
import { appLocale } from "@/lib/app-locale";
import { assertDemoRoom } from "@/lib/demo-rows";
import { translatorFor } from "@/lib/i18n";
import { fromZonedInput } from "@/lib/zoned-time";
import { scheduleValidationState } from "./errors";

// Every action authorizes inside the module call (assertCan); a page hiding a form is not enforcement.

async function ui() {
  const locale = await appLocale();
  const t = translatorFor(locale, "schedule");
  const opts: RunOptions = { onValidationError: (err) => scheduleValidationState(err, locale) };
  return { t, opts };
}

const revalidate = () => revalidatePath("/schedule");

const LONGEST_PRESET = Math.max(...Object.values(SCHEDULE_PRESETS).map((rows) => rows.length));

export async function saveScheduleItemAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { t, opts } = await ui();
  const schema = z.object({
    id: z.union([z.literal(""), z.uuid()]).optional(),
    eventId: z.string().optional(),
    startsAt: z.string(),
    endsAt: z.string().optional(),
    title: z.string(),
    place: z.string().optional(),
    owners: z.string().optional(),
    side: z.enum(GUEST_SIDES, { error: t("errors.invalid") }),
    auspiciousNote: z.string().optional(),
    notes: z.string().optional(),
  });
  return runAction(
    schema,
    formData,
    async ({ id, eventId, startsAt: startsRaw, endsAt: endsRaw, ...input }, ctx) => {
      const startsAt = fromZonedInput(startsRaw, ctx.timezone);
      const endsAt = endsRaw ? fromZonedInput(endsRaw, ctx.timezone) : null;
      const issues = [
        ...(startsAt === null ? [{ path: "startsAt", message: startsRaw ? "invalid" : "required" }] : []),
        ...(endsRaw && endsAt === null ? [{ path: "endsAt", message: "invalid" }] : []),
      ];
      if (issues.length > 0) throw new ValidationError(issues);
      if (!id) await assertDemoRoom(ctx, "scheduleItems");
      await upsertScheduleItem(ctx, {
        ...input,
        ...(id ? { id } : {}),
        eventId: eventId ? eventId : null,
        startsAt: startsAt!,
        endsAt,
      });
      revalidate();
      return t("saved");
    },
    { ...opts, demo: "open" },
  );
}

export async function deleteScheduleItemAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { t, opts } = await ui();
  return runAction(
    z.object({ id: z.uuid() }),
    formData,
    async ({ id }, ctx) => {
      await deleteScheduleItem(ctx, id);
      revalidate();
      return t("deleted");
    },
    opts,
  );
}

export async function applyPresetAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { t, opts } = await ui();
  // runAction turns a ConflictError into the generic message, so the expected "event already has items" case is
  // flagged here and answered with its own text.
  let notEmpty = false;
  const state = await runAction(
    z.object({ eventId: z.uuid() }),
    formData,
    async ({ eventId }, ctx) => {
      await assertDemoRoom(ctx, "scheduleItems", LONGEST_PRESET);
      try {
        await applySchedulePreset(ctx, eventId);
      } catch (err) {
        if (!(err instanceof ConflictError)) throw err;
        notEmpty = true;
        return;
      }
      revalidate();
      return t("presetDone");
    },
    { ...opts, demo: "open" },
  );
  return notEmpty ? { ok: false, error: t("errors.not_empty") } : state;
}
