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
  /**
   * The workspace may belong to a stranger: its edited template, From name and Reply-To are ignored and its name is
   * put in with URLs removed, so the mail cannot be turned into someone else's message.
   */
  untrustedTenant?: boolean;
};

const MAX_UNTRUSTED_NAME = 80;
// A scheme, `www.`, a bare domain or a bare IPv4 address: mail clients turn all of them into links.
const URL_LIKE =
  /(?:[a-z][a-z0-9+.-]*:\/\/|www\.)\S*|(?:[\p{L}\p{N}-]+\.)+(?:xn--[a-z0-9-]+|\p{L}{2,})(?:[/?#:]\S*)?|(?<![\p{N}.])(?:\d{1,3}\.){3}\d{1,3}(?![\p{N}]|\.\p{N})(?:[/?#:]\S*)?/giu;

function withoutUrls(name: string): string {
  const plain = name
    // Full-width and half-width forms read as the plain ones, so they link like them.
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    // Invisible characters would split a URL past the pattern below.
    .replace(/[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, "")
    // The ideographic full stop separates domain labels like a dot does.
    .replace(/。/g, ".")
    .replace(URL_LIKE, " ")
    .replace(/\s+/g, " ")
    .trim();
  return Array.from(plain).slice(0, MAX_UNTRUSTED_NAME).join("").trim();
}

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
    ...(i.untrustedTenant ? { ignoreTenantOverrides: true } : {}),
    vars: {
      // A name that was nothing but a link leaves no gap in the sentence.
      tenantName: i.untrustedTenant ? withoutUrls(tenant.name) || templates.appName : tenant.name,
      inviteUrl: `${i.baseUrl.replace(/\/+$/, "")}/invite/${i.token}`,
      roleLabel: i.roleLabel,
      expiresAt: formatDateTimeLocale(i.expiresAt, i.tz, i.locale),
    },
  });
}
