"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { mailTemplates } from "@app/app-config";
import { pickLocale } from "@app/shared/locale";
import { appLocale } from "@/lib/app-locale";
import { translatorFor } from "@/lib/i18n";
import { runAction, type ActionState } from "@/lib/action";

// Both actions authorize inside @app/core (assertCan); the page hiding a form is not enforcement.

const saveSchema = z.object({
  key: z.string().min(1),
  locale: z.string().optional(),
  subject: z.string(),
  body: z.string(),
});
const resetSchema = z.object({ key: z.string().min(1), locale: z.string().optional() });

export async function saveTemplateAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return runAction(saveSchema, formData, async ({ key, locale, subject, body }, ctx) => {
    await mailTemplates.save(ctx, key, { subject, body }, pickLocale([locale], "vi"));
    revalidatePath("/settings/mail-templates", "layout");
    return translatorFor(await appLocale(), "settings")("mailTemplates.saved");
  });
}

export async function resetTemplateAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return runAction(resetSchema, formData, async ({ key, locale }, ctx) => {
    await mailTemplates.reset(ctx, key, pickLocale([locale], "vi"));
    revalidatePath("/settings/mail-templates", "layout");
    return translatorFor(await appLocale(), "settings")("mailTemplates.resetDone");
  });
}
