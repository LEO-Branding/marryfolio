import { eq, schema } from "@app/db";
import { formatDateTimeLocale } from "@app/shared/format";
import type { Locale } from "@app/shared/locale";
import { NotFoundError } from "../errors.js";
import type { DbOrTx } from "../tenancy/context.js";
import type { MailTemplates } from "./templates.js";

export type InviteMailInput = {
  tenantId: string;
  inviteId: string;
  token: string;
  email: string;
  role: string;
  roleLabel: string;
  baseUrl: string;
  mailDomain: string;
  expiresAt: Date;
  tz: string;
  /** The recipient's language: picks the template translation and the date form; `roleLabel` must match it. */
  locale: Locale;
};

/**
 * The invite is the product and the mail a convenience: a render or sender failure must not undo
 * the invite. The savepoint keeps a failed statement from poisoning the caller's transaction.
 */
export async function tryEnqueueInviteMail(
  tx: DbOrTx,
  templates: MailTemplates,
  i: InviteMailInput,
): Promise<{ id: string | null; error: unknown }> {
  try {
    const row = await tx.transaction((sp) => sendInviteMail(sp, templates, i));
    return { id: row?.id ?? null, error: null };
  } catch (error) {
    return { id: null, error: error ?? new Error("invite mail failed") };
  }
}

/** Only enqueues: callers run `dispatchNow` after their transaction commits, never inside it. */
export async function sendInviteMail(
  tx: DbOrTx,
  templates: MailTemplates,
  i: InviteMailInput,
): Promise<{ id: string } | null> {
  const [tenant] = await tx
    .select({ name: schema.tenants.name })
    .from(schema.tenants)
    .where(eq(schema.tenants.id, i.tenantId));
  if (!tenant) throw new NotFoundError("tenant");
  return templates.send(tx, {
    tenantId: i.tenantId,
    key: "core.invite",
    to: i.email,
    dedupeKey: `invite:${i.inviteId}`,
    mailDomain: i.mailDomain,
    locale: i.locale,
    vars: {
      tenantName: tenant.name,
      inviteUrl: `${i.baseUrl.replace(/\/+$/, "")}/invite/${i.token}`,
      roleLabel: i.roleLabel,
      expiresAt: formatDateTimeLocale(i.expiresAt, i.tz, i.locale),
    },
  });
}
