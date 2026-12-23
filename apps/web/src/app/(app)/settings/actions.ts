"use server";

import { revalidatePath } from "next/cache";
import { mailTemplates } from "@app/app-config";
import {
  NotFoundError,
  changeRole,
  createInvite,
  dispatchNow,
  safeErr,
  setMemberDisabled,
  tryEnqueueInviteMail,
  updateSettings,
  updateTenantProfile,
} from "@app/core";
import { appLocale } from "@/lib/app-locale";
import { translatorFor } from "@/lib/i18n";
import { roleLabel } from "@/lib/staff-labels";
import { runAction, type ActionState } from "@/lib/action";
import {
  generalSchema,
  inviteCreateSchema,
  memberLockSchema,
  roleChangeSchema,
} from "@/lib/forms/settings";
import { moduleSettingsSchema, settingsModuleOf, settingsPatchFromForm } from "@/lib/module-settings-form";
import { mailDryRun, optionalMailDomain, requireMailer } from "@/lib/mail";
import { db, env, logger } from "@/lib/server";

// Every action authorizes inside the @app/core call (assertCan); the page hiding a form is not enforcement.

export async function saveGeneralAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return runAction(generalSchema, formData, async (input, ctx) => {
    await updateTenantProfile(ctx, input);
    // The tenant name is in the app shell and the timezone feeds every page.
    revalidatePath("/", "layout");
    return translatorFor(await appLocale(), "settings")("general.saved");
  });
}

/** One action for every module form: core validates the patch against the module's own schema. */
export async function saveModuleSettingsAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runAction(moduleSettingsSchema, formData, async ({ module: id, ...fields }, ctx) => {
    const mod = settingsModuleOf(id);
    if (!mod) throw new NotFoundError("module");
    await updateSettings(ctx, mod, settingsPatchFromForm(mod, fields));
    revalidatePath("/settings");
    return translatorFor(await appLocale(), "settings")("moduleSaved");
  });
}

export async function changeRoleAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return runAction(roleChangeSchema, formData, async ({ membershipId, role }, ctx) => {
    await changeRole(ctx, { membershipId, role });
    revalidatePath("/settings/staff");
    return translatorFor(await appLocale(), "settings")("staff.roleChanged");
  });
}

export async function setMemberDisabledAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return runAction(memberLockSchema, formData, async ({ membershipId, disabled }, ctx) => {
    await setMemberDisabled(ctx, { membershipId, disabled });
    revalidatePath("/settings/staff");
    return translatorFor(await appLocale(), "settings")(disabled ? "staff.locked" : "staff.unlocked");
  });
}

/** The link travels in `message`: it is shown once from this response and stored nowhere else. */
export async function createInviteAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return runAction(inviteCreateSchema, formData, async (input, ctx) => {
    // The invite goes out in the inviter's language (their choice, else the wedding default), like this page.
    const locale = await appLocale();
    const t = translatorFor(locale, "settings");
    const mailDomain = optionalMailDomain();
    const canMail = mailDomain !== null && (mailDryRun() || Boolean(process.env.RESEND_API_KEY));
    const baseUrl = env.BETTER_AUTH_URL.replace(/\/+$/, "");
    // One transaction: no invite without its queued mail, no queued mail without its invite.
    let mailError: unknown = null;
    const { token, mailId } = await db.transaction(async (tx) => {
      const txCtx = { ...ctx, db: tx };
      const invite = await createInvite(txCtx, input);
      const queued =
        canMail && mailDomain !== null
          ? await tryEnqueueInviteMail(tx, mailTemplates, {
              tenantId: ctx.tenantId,
              inviteId: invite.inviteId,
              token: invite.token,
              email: input.email.trim().toLowerCase(),
              role: input.role,
              roleLabel: roleLabel(input.role, locale),
              locale,
              baseUrl,
              mailDomain,
              expiresAt: invite.expiresAt,
              tz: ctx.timezone,
            })
          : null;
      mailError = queued?.error ?? null;
      return { token: invite.token, mailId: queued?.id ?? null };
    });
    const message = `${baseUrl}/invite/${token}`;
    if (mailError !== null) {
      logger.error({ err: safeErr(mailError) }, "invite email not queued");
      return { message, notice: t("staff.mailFailed") };
    }
    if (!canMail) return { message, notice: t("staff.mailNotConfigured") };
    if (mailId) {
      // After the commit and never fatal: the invite exists and the link is shown either way. A row
      // that is not sent here stays queued for the next `mail` run.
      try {
        await dispatchNow({ db, mailer: requireMailer(), log: logger, now: () => new Date() }, mailId);
      } catch (err) {
        logger.error({ err: safeErr(err) }, "invite email dispatch failed");
      }
    }
    return { message };
  });
}
