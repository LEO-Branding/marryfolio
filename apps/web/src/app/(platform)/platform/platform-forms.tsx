"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { Result } from "@/components/action-result";
import { useActionForm } from "@/lib/use-action-form";
import {
  banUserAction,
  createTenantAction,
  liftTenantSuspensionAction,
  reinviteTenantAction,
  renameTenantAction,
  suspendTenantAction,
  unbanUserAction,
} from "./actions";

const input = "rounded border p-2";

function FieldError({ message }: { message: string | undefined }) {
  return message ? (
    <span role="alert" className="text-xs text-destructive">
      {message}
    </span>
  ) : null;
}

export function CreateTenantForm({
  timezones,
  defaultTimezone,
}: {
  timezones: string[];
  defaultTimezone: string;
}) {
  const t = useTranslations("platform");
  const [state, formProps, pending] = useActionForm(createTenantAction);
  // The link is the ok-message of the latest response; a failure never carries one.
  const link = state?.ok ? (state.message ?? null) : null;
  const notice = state?.ok ? (state.notice ?? null) : null;
  const fe = state && !state.ok ? (state.fieldErrors ?? {}) : {};
  return (
    <div className="flex max-w-md flex-col gap-4">
      <form {...formProps} className="flex flex-col gap-3">
        <label className="flex flex-col gap-1 text-sm">
          {t("forms.createTenant.name")}
          <input name="name" required maxLength={200} className={input} />
          <FieldError message={fe.name} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {t("forms.createTenant.slug")}
          <input
            name="slug"
            required
            maxLength={63}
            placeholder={t("forms.createTenant.slugPlaceholder")}
            className={input}
          />
          <FieldError message={fe.slug} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {t("forms.createTenant.timezone")}
          <select name="timezone" defaultValue={defaultTimezone} className={input}>
            {timezones.map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </select>
          <FieldError message={fe.timezone} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {t("forms.createTenant.adminEmail")}
          <input name="adminEmail" type="email" required autoComplete="off" className={input} />
          <FieldError message={fe.adminEmail} />
        </label>
        <div>
          <button
            disabled={pending}
            className="rounded border px-3 py-2 text-sm disabled:opacity-50"
          >
            {pending ? t("forms.createTenant.submitting") : t("forms.createTenant.submit")}
          </button>
        </div>
      </form>
      {state && !state.ok && Object.keys(fe).length === 0 && <Result state={state} />}
      {link && <InviteLink key={link} link={link} notice={notice} headline={t("forms.createTenant.created")} />}
    </div>
  );
}

/** The one-time invite link with its copy button, shared by workspace creation and re-sending the first-admin invite. */
function InviteLink({ link, notice, headline }: { link: string; notice: string | null; headline: string }) {
  const t = useTranslations("platform");
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex min-w-0 flex-col gap-1 text-sm">
      <p className="text-green-700">{headline}</p>
      {notice && <p className="text-amber-700">{notice}</p>}
      <p className="text-zinc-600">{t("forms.createTenant.linkHint")}</p>
      <div className="flex gap-2">
        <input readOnly value={link} className={`${input} min-w-0 flex-1 font-mono text-xs`} />
        <button
          type="button"
          onClick={async () => {
            await navigator.clipboard.writeText(link);
            setCopied(true);
          }}
          className="rounded border px-2 py-1 text-xs"
        >
          {copied ? t("forms.createTenant.copied") : t("forms.createTenant.copy")}
        </button>
      </div>
    </div>
  );
}

export function ReinviteTenantForm({ tenantId, defaultLocale }: { tenantId: string; defaultLocale: "vi" | "ja" }) {
  const t = useTranslations("platform");
  const [state, formProps, pending] = useActionForm(reinviteTenantAction, { confirm: t("forms.reinvite.confirm") });
  const link = state?.ok ? (state.message ?? null) : null;
  const headline = state?.ok ? (state.headline ?? "") : "";
  const notice = state?.ok ? (state.notice ?? null) : null;
  return (
    <form {...formProps} className="flex min-w-0 flex-col gap-2">
      <input type="hidden" name="tenantId" value={tenantId} />
      <label className="flex flex-wrap items-center gap-2 text-xs">
        {t("forms.reinvite.language")}
        <select name="locale" defaultValue={defaultLocale} className="rounded border p-1 text-xs">
          <option value="vi">{t("forms.reinvite.languageVi")}</option>
          <option value="ja">{t("forms.reinvite.languageJa")}</option>
        </select>
      </label>
      <div>
        <button disabled={pending} className="rounded border px-2 py-1 text-xs disabled:opacity-50">
          {pending ? t("forms.reinvite.submitting") : t("forms.reinvite.submit")}
        </button>
      </div>
      {state && !state.ok && <Result state={state} />}
      {link && <InviteLink key={link} link={link} notice={notice} headline={headline} />}
    </form>
  );
}

export function RenameTenantForm({ tenantId, name }: { tenantId: string; name: string }) {
  const t = useTranslations("platform");
  const [state, formProps, pending] = useActionForm(renameTenantAction);
  const fe = state && !state.ok ? (state.fieldErrors ?? {}) : {};
  return (
    <form {...formProps} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="tenantId" value={tenantId} />
      <input
        name="name"
        required
        defaultValue={name}
        maxLength={200}
        aria-label={t("forms.rename.name")}
        className="rounded border p-1 text-sm"
      />
      <button disabled={pending} className="rounded border px-2 py-1 text-xs disabled:opacity-50">
        {pending ? t("forms.rename.submitting") : t("forms.rename.submit")}
      </button>
      <FieldError message={fe.name} />
      <Result state={state} />
    </form>
  );
}

export function SuspendForm({ tenantId, suspended }: { tenantId: string; suspended: boolean }) {
  const t = useTranslations("platform");
  const [state, formProps, pending] = useActionForm(suspended ? liftTenantSuspensionAction : suspendTenantAction, {
    confirm: suspended ? t("forms.suspend.confirmLift") : t("forms.suspend.confirmSuspend"),
  });
  const fe = state && !state.ok ? (state.fieldErrors ?? {}) : {};
  return (
    <form {...formProps} className="flex flex-col gap-2">
      <input type="hidden" name="tenantId" value={tenantId} />
      {!suspended && (
        <>
          <textarea
            name="reason"
            required
            maxLength={500}
            rows={2}
            placeholder={t("forms.suspend.reasonPlaceholder")}
            aria-label={t("forms.suspend.reason")}
            className="rounded border p-2 text-sm"
          />
          <FieldError message={fe.reason} />
        </>
      )}
      <div>
        <button
          disabled={pending}
          className="rounded border border-destructive px-2 py-1 text-xs text-destructive disabled:opacity-50"
        >
          {pending ? t("forms.suspend.submitting") : suspended ? t("forms.suspend.lift") : t("forms.suspend.suspend")}
        </button>
      </div>
      <Result state={state} />
    </form>
  );
}

export function BanForm({ userId, banned }: { userId: string; banned: boolean }) {
  const t = useTranslations("platform");
  const [state, formProps, pending] = useActionForm(banned ? unbanUserAction : banUserAction, {
    confirm: banned ? t("forms.ban.confirmUnban") : t("forms.ban.confirmBan"),
  });
  const fe = state && !state.ok ? (state.fieldErrors ?? {}) : {};
  return (
    <form {...formProps} className="flex flex-col gap-2">
      <input type="hidden" name="userId" value={userId} />
      <textarea
        name="reason"
        required
        maxLength={500}
        rows={2}
        placeholder={t("forms.ban.reasonPlaceholder")}
        aria-label={t("forms.ban.reason")}
        className="rounded border p-2 text-sm"
      />
      <FieldError message={fe.reason} />
      <div>
        <button
          disabled={pending}
          className="rounded border border-destructive px-2 py-1 text-xs text-destructive disabled:opacity-50"
        >
          {pending ? t("forms.ban.submitting") : banned ? t("forms.ban.unban") : t("forms.ban.ban")}
        </button>
      </div>
      <Result state={state} />
    </form>
  );
}
