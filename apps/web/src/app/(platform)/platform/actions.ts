"use server";

import { revalidatePath } from "next/cache";
import { mailTemplates } from "@app/app-config";
import {
  banUser,
  createTenantWithAdmin,
  dispatchNow,
  liftTenantSuspension,
  reissueTenantAdminInvite,
  renameTenant,
  safeErr,
  suspendTenant,
  unbanUser,
} from "@app/core";
import { runPlatformAction, type ActionState } from "@/lib/action";
import {
  tenantCreateSchema,
  tenantReinviteSchema,
  tenantRenameSchema,
  tenantSuspendSchema,
  tenantUnsuspendSchema,
  userBanSchema,
  userUnbanSchema,
} from "@/lib/forms/platform";
import { requestLocale } from "@/lib/app-locale";
import { translatorFor } from "@/lib/i18n";
import { roleLabel } from "@/lib/staff-labels";
import { mailDryRun, optionalMailDomain, requireMailer } from "@/lib/mail";
import { db, env, logger } from "@/lib/server";

// Every action runs through runPlatformAction (session guard, then asPlatformActor against the DB);
// a page hiding a form is not enforcement.

async function platformT() {
  return translatorFor(await requestLocale(), "platform");
}

/** The link travels in `message`: it is shown once from this response and stored nowhere else. */
export async function createTenantAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return runPlatformAction(tenantCreateSchema, formData, async (input, actor) => {
    const mailDomain = optionalMailDomain();
    const canMail = mailDomain !== null && (mailDryRun() || Boolean(process.env.RESEND_API_KEY));
    // A new tenant has no wedding yet: its first admin's invite goes out in the creating admin's language.
    const locale = await requestLocale();
    const baseUrl = env.BETTER_AUTH_URL.replace(/\/+$/, "");
    const res = await createTenantWithAdmin(actor, {
      ...input,
      ...(canMail && mailDomain !== null
        ? { mail: { templates: mailTemplates, baseUrl, mailDomain, roleLabel: roleLabel("admin", locale), locale } }
        : {}),
    });
    revalidatePath("/platform", "layout");
    const message = `${baseUrl}/invite/${res.inviteToken}`;
    if (res.mailError !== null) {
      logger.error({ err: safeErr(res.mailError) }, "tenant admin invite email not queued");
      return { message, notice: (await platformT())("actions.mailFailed") };
    }
    if (!canMail) return { message, notice: (await platformT())("actions.mailNotConfigured") };
    if (res.mailId) {
      // After the commit and never fatal: the tenant exists and the link is shown either way. A row
      // that is not sent here stays queued for the next `mail` run.
      try {
        const sent = await dispatchNow({ db, mailer: requireMailer(), log: logger, now: () => new Date() }, res.mailId);
        if (sent === "failed") return { message, notice: (await platformT())("actions.mailFailed") };
      } catch (err) {
        logger.error({ err: safeErr(err) }, "tenant admin invite email dispatch failed");
      }
    }
    return { message };
  });
}

/** Same delivery rules as createTenantAction, but the operator picks the mail language; the new link travels in `message` and is shown once. */
export async function reinviteTenantAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return runPlatformAction(tenantReinviteSchema, formData, async ({ tenantId, locale }, actor) => {
    const mailDomain = optionalMailDomain();
    const canMail = mailDomain !== null && (mailDryRun() || Boolean(process.env.RESEND_API_KEY));
    const baseUrl = env.BETTER_AUTH_URL.replace(/\/+$/, "");
    const res = await reissueTenantAdminInvite(actor, {
      tenantId,
      ...(canMail && mailDomain !== null
        ? { mail: { templates: mailTemplates, baseUrl, mailDomain, roleLabel: roleLabel("admin", locale), locale } }
        : {}),
    });
    revalidatePath("/platform/tenants");
    const message = `${baseUrl}/invite/${res.token}`;
    const headline = (await platformT())("forms.reinvite.issued", { email: res.email });
    if (res.mailError !== null) {
      logger.error({ err: safeErr(res.mailError) }, "tenant admin re-invite email not queued");
      return { message, headline, notice: (await platformT())("actions.mailFailed") };
    }
    if (!canMail) return { message, headline, notice: (await platformT())("actions.mailNotConfigured") };
    if (res.mailId) {
      try {
        const sent = await dispatchNow({ db, mailer: requireMailer(), log: logger, now: () => new Date() }, res.mailId);
        if (sent === "failed") return { message, headline, notice: (await platformT())("actions.mailFailed") };
      } catch (err) {
        logger.error({ err: safeErr(err) }, "tenant admin re-invite email dispatch failed");
      }
    }
    return { message, headline };
  });
}

export async function renameTenantAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return runPlatformAction(tenantRenameSchema, formData, async ({ tenantId, name }, actor) => {
    await renameTenant(actor, tenantId, name);
    revalidatePath("/platform/tenants");
    return (await platformT())("actions.tenantRenamed");
  });
}

export async function suspendTenantAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return runPlatformAction(tenantSuspendSchema, formData, async (input, actor) => {
    await suspendTenant(actor, input);
    revalidatePath("/platform/tenants");
    return (await platformT())("actions.tenantSuspended");
  });
}

export async function liftTenantSuspensionAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return runPlatformAction(tenantUnsuspendSchema, formData, async ({ tenantId }, actor) => {
    await liftTenantSuspension(actor, tenantId);
    revalidatePath("/platform/tenants");
    return (await platformT())("actions.tenantSuspensionLifted");
  });
}

export async function banUserAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return runPlatformAction(userBanSchema, formData, async (input, actor) => {
    await banUser(actor, input);
    revalidatePath("/platform/users");
    return (await platformT())("actions.userBanned");
  });
}

export async function unbanUserAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return runPlatformAction(userUnbanSchema, formData, async (input, actor) => {
    await unbanUser(actor, input);
    revalidatePath("/platform/users");
    return (await platformT())("actions.userUnbanned");
  });
}
