"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { ConflictError, NotFoundError, ValidationError } from "@app/core";
import { getTemplate } from "@app/invitation-templates";
import {
  createWedding,
  deleteEvent,
  getWedding,
  publish,
  saveContent,
  setTemplate,
  unpublish,
  updateWeddingSettings,
  upsertEvent,
} from "@app/module-wedding";
import { LOCALES } from "@app/shared/locale";
import { runAction, type ActionState, type RunOptions } from "@/lib/action";
import { appLocale } from "@/lib/app-locale";
import { demoDraft } from "@/lib/demo";
import { demoMode } from "@/lib/demo-mode";
import { translatorFor } from "@/lib/i18n";
import { planGate } from "@/lib/plan";
import { readForm, schemaToFields } from "@/lib/schema-form";
import { weddingValidationState } from "@/lib/wedding-errors";
import { fromZonedInput } from "@/lib/zoned-time";

// Every action authorizes inside the module call (assertCan); a page hiding a form is not enforcement.

async function ui() {
  const locale = await appLocale();
  const t = translatorFor(locale, "wedding");
  const opts: RunOptions = { onValidationError: (err) => weddingValidationState(err, locale) };
  return { locale, t, opts };
}

// Checkbox: present when ticked, absent otherwise.
const checkbox = z
  .string()
  .optional()
  .transform((v) => v !== undefined);

const revalidate = () => revalidatePath("/wedding", "layout");

export async function createWeddingAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { t, opts } = await ui();
  const schema = z.object({
    market: z.enum(["vn", "jp"], { error: t("errors.invalid") }),
    title: z.string().trim().min(1, t("errors.required")).max(200, t("errors.too_long")),
    slug: z.string().trim().toLowerCase(),
  });
  return runAction(
    schema,
    formData,
    async (input, ctx) => {
      try {
        await createWedding(ctx, input);
      } catch (err) {
        // Someone else created it meanwhile: the workspace exists, so go there.
        if (!(err instanceof ConflictError)) throw err;
      }
      revalidate();
      redirect("/wedding/template");
    },
    opts,
  );
}

export async function saveSettingsAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { t, opts } = await ui();
  const schema = z.object({
    title: z.string(),
    defaultLocale: z.enum(LOCALES, { error: t("errors.invalid") }),
    rsvpDeadline: z.string().transform((v) => (v.trim() === "" ? null : v.trim())),
    rsvpAskAddress: checkbox,
    noindex: checkbox,
  });
  return runAction(
    schema,
    formData,
    async (input, ctx) => {
      await updateWeddingSettings(ctx, input);
      revalidate();
      return t("settings.saved");
    },
    opts,
  );
}

export async function saveEventAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { t, opts } = await ui();
  const schema = z.object({
    id: z.union([z.literal(""), z.uuid()]).optional(),
    kind: z.string(),
    title: z.string().optional(),
    startsAt: z.string(),
    doorsAt: z.string().optional(),
    venueName: z.string().optional(),
    address: z.string().optional(),
    mapUrl: z.string().optional(),
    notes: z.string().optional(),
    sort: z.coerce.number({ error: t("errors.invalid") }).int(t("errors.invalid")).optional(),
    rsvpEnabled: checkbox,
    familyOnly: checkbox,
  });
  return runAction(
    schema,
    formData,
    async ({ id, startsAt: startsRaw, doorsAt: doorsRaw, ...input }, ctx) => {
      const startsAt = fromZonedInput(startsRaw, ctx.timezone);
      const doorsAt = doorsRaw ? fromZonedInput(doorsRaw, ctx.timezone) : null;
      const issues = [
        ...(startsAt === null ? [{ path: "startsAt", message: "invalid" }] : []),
        ...(doorsRaw && doorsAt === null ? [{ path: "doorsAt", message: "invalid" }] : []),
      ];
      if (issues.length > 0) throw new ValidationError(issues);
      await upsertEvent(ctx, { ...input, ...(id ? { id } : {}), startsAt: startsAt!, doorsAt });
      revalidate();
      return id ? t("events.saved") : t("events.created");
    },
    opts,
  );
}

export async function deleteEventAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { t, opts } = await ui();
  return runAction(
    z.object({ id: z.uuid() }),
    formData,
    async ({ id }, ctx) => {
      await deleteEvent(ctx, id);
      revalidate();
      return t("events.deleted");
    },
    opts,
  );
}

export async function setTemplateAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { locale, t, opts } = await ui();
  const plan = planGate();
  const state = await runAction(
    z.object({ templateId: z.string() }),
    formData,
    async ({ templateId }, ctx) => {
      await plan.watch(ctx, setTemplate(ctx, templateId));
      revalidate();
      return t("template.chosen");
    },
    { ...opts, demo: "open" },
  );
  return plan.link(state, translatorFor(locale, "errors")("upgrade"));
}

/**
 * The form is generated from the chosen template's schema; `locale` is not a form field and is kept as stored.
 * Field errors are keyed by input name, not content path, so they land on the row the couple sees.
 */
export async function saveContentAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { locale, t } = await ui();
  let formName = (contentPath: string) => contentPath;
  return runAction(
    z.object({}),
    formData,
    async (_input, ctx) => {
      const wedding = await getWedding(ctx);
      if (!wedding) throw new NotFoundError("wedding");
      const tpl = wedding.templateId === null ? null : getTemplate(wedding.templateId);
      if (!tpl) throw new ValidationError([{ path: "templateId", message: "required" }]);
      const read = readForm(schemaToFields(tpl.schema, locale), formData);
      formName = read.formName;
      await saveContent(ctx, demoDraft({ ...read.content, locale: wedding.content?.locale }, wedding.content));
      revalidate();
      return demoMode() ? translatorFor(locale, "auth")("demo.draftSaved") : t("content.saved");
    },
    {
      demo: "open",
      onValidationError: (err) =>
        weddingValidationState(new ValidationError(err.issues.map((i) => ({ ...i, path: formName(i.path) }))), locale),
    },
  );
}

export async function publishAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { locale, t, opts } = await ui();
  const plan = planGate();
  const state = await runAction(
    z.object({}),
    formData,
    async (_input, ctx) => {
      await plan.watch(ctx, publish(ctx));
      revalidate();
      return t("publish.published");
    },
    opts,
  );
  return plan.link(state, translatorFor(locale, "errors")("upgrade"));
}

export async function unpublishAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { t, opts } = await ui();
  return runAction(
    z.object({}),
    formData,
    async (_input, ctx) => {
      await unpublish(ctx);
      revalidate();
      return t("publish.unpublished");
    },
    opts,
  );
}
