"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { defaultInviteRole } from "@/lib/forms/invite-role";
import { useActionForm } from "@/lib/use-action-form";
import { Result } from "@/components/action-result";
import { changeRoleAction, createInviteAction, setMemberDisabledAction } from "./actions";

const input = "rounded border p-2";
const NOTICE_CLASS = { success: "text-success", warning: "text-warning", destructive: "text-destructive" };

export function RoleForm({
  membershipId,
  role,
  roles,
}: {
  membershipId: string;
  role: string;
  roles: { value: string; label: string }[];
}) {
  const t = useTranslations("settings");
  const [state, formProps, pending] = useActionForm(changeRoleAction);
  return (
    <form {...formProps} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="membershipId" value={membershipId} />
      <select name="role" aria-label={t("staff.role")} defaultValue={role} className="rounded border p-1 text-sm">
        {roles.map((r) => (
          <option key={r.value} value={r.value}>
            {r.label}
          </option>
        ))}
      </select>
      <button disabled={pending} className="rounded border px-2 py-1 text-xs disabled:opacity-50">
        {pending ? t("saving") : t("staff.changeRole")}
      </button>
      <Result state={state} />
    </form>
  );
}

/** Two-click confirm kept in component state: the first click arms the button, the second submits. */
export function MemberLockForm({ membershipId, disabled }: { membershipId: string; disabled: boolean }) {
  const t = useTranslations("settings");
  const [state, formProps, pending] = useActionForm(setMemberDisabledAction);
  const [armed, setArmed] = useState(false);
  return (
    <form {...formProps} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="membershipId" value={membershipId} />
      <input type="hidden" name="disabled" value={disabled ? "false" : "true"} />
      {armed ? (
        <>
          <button disabled={pending} className="rounded border border-destructive px-2 py-1 text-xs text-destructive disabled:opacity-50">
            {pending ? t("staff.processing") : t(disabled ? "staff.confirmUnlock" : "staff.confirmLock")}
          </button>
          <button type="button" onClick={() => setArmed(false)} className="rounded border px-2 py-1 text-xs">
            {t("staff.cancel")}
          </button>
        </>
      ) : (
        <button type="button" onClick={() => setArmed(true)} className="rounded border px-2 py-1 text-xs">
          {t(disabled ? "staff.unlock" : "staff.lock")}
        </button>
      )}
      <Result state={state} />
    </form>
  );
}

/** `mailOnly`: the invite link is only mailed (public sign-up on), so no link comes back to copy. */
export function InviteForm({ roles, mailOnly }: { roles: { value: string; label: string }[]; mailOnly: boolean }) {
  const t = useTranslations("settings");
  const [state, formProps, pending] = useActionForm(createInviteAction);
  const [copied, setCopied] = useState(false);
  // The link is the ok-message of the latest response; it is empty when the invite was only mailed.
  const link = state?.ok ? state.message || null : null;
  const notice = state?.ok ? (state.notice ?? null) : null;
  const tone = (state?.ok ? state.noticeTone : undefined) ?? "success";
  const fe = state && !state.ok ? (state.fieldErrors ?? {}) : {};
  return (
    <div className="flex flex-col gap-2">
      <form {...formProps} className="flex flex-wrap items-start gap-2">
        <label className="flex flex-col gap-1 text-sm">
          <span className="sr-only">{t("staff.email")}</span>
          <input
            name="email"
            type="email"
            required
            placeholder={t("staff.emailPlaceholder")}
            autoComplete="off"
            className={input}
          />
          {fe.email && (
            <span role="alert" className="text-xs text-destructive">
              {fe.email}
            </span>
          )}
        </label>
        <select name="role" aria-label={t("staff.role")} defaultValue={defaultInviteRole(roles)} className="rounded border p-2 text-sm">
          {roles.map((r) => (
            <option key={r.value} value={r.value}>
              {r.label}
            </option>
          ))}
        </select>
        <button
          disabled={pending}
          onClick={() => setCopied(false)}
          className="rounded border px-3 py-2 text-sm disabled:opacity-50"
        >
          {mailOnly
            ? t(pending ? "staff.sending" : "staff.send")
            : t(pending ? "staff.creating" : "staff.createLink")}
        </button>
      </form>
      {state && !state.ok && !fe.email && <Result state={state} />}
      {!link && notice && (
        <p role="status" className={`text-sm ${NOTICE_CLASS[tone]}`}>
          {notice}
        </p>
      )}
      {link && (
        <div className="flex flex-col gap-1 text-sm">
          {notice && <p className="text-amber-700">{notice}</p>}
          <p className="text-zinc-600">{t("staff.linkOnce")}</p>
          <div className="flex gap-2">
            <input readOnly value={link} className={`${input} flex-1 font-mono text-xs`} />
            <button
              type="button"
              onClick={async () => {
                await navigator.clipboard.writeText(link);
                setCopied(true);
              }}
              className="rounded border px-2 py-1 text-xs"
            >
              {copied ? t("staff.copied") : t("staff.copy")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
