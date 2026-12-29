import { and, eq, schema, sql } from "@app/db";
import type { Locale } from "@app/shared/locale";
import { actorOf, audit } from "../audit.js";
import { coreModule } from "../core-module.js";
import { NotFoundError, ValidationError } from "../errors.js";
import type { MailTemplateDef } from "../module.js";
import { readModuleSettings } from "../settings.js";
import { assertCan, type DbOrTx, type TenantContext } from "../tenancy/context.js";
import { enqueueMail } from "./outbox.js";
import { buildSender, escapeHtml } from "./sender.js";

const MAX_SUBJECT = 200;
const MAX_BODY = 20_000;

const PLACEHOLDER = /\{\{\s*([a-zA-Z][a-zA-Z0-9_]*)\s*\}\}/g;

/** Unique placeholder names in first-seen order. */
export function placeholdersOf(s: string): string[] {
  return [...new Set([...s.matchAll(PLACEHOLDER)].map((m) => m[1]!))];
}

// Stops before an escaped quote or angle bracket so a value cannot extend the link past its own text.
const URL_RE = /https?:\/\/(?:(?!&(?:lt|gt|quot|#39);)\S)+/g;

function linkify(escaped: string): string {
  return escaped.replace(URL_RE, (url) => {
    const trailing = /[.,;:!?)]+$/.exec(url)?.[0] ?? "";
    const href = url.slice(0, url.length - trailing.length);
    return `<a href="${href}">${href}</a>${trailing}`;
  });
}

function toHtml(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .trim()
    .split(/\n[ \t]*\n+/)
    .map((p) => `<p>${linkify(escapeHtml(p)).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

/**
 * Throws before returning anything if a placeholder has no value, so a mail with a literal `{{x}}`
 * can never be built. Values are inserted in one pass and never re-scanned for placeholders.
 */
export function renderTemplate(
  subject: string,
  body: string,
  vars: Record<string, string>,
): { subject: string; text: string; html: string } {
  const missing = [...placeholdersOf(subject), ...placeholdersOf(body)].filter(
    (n) => !Object.hasOwn(vars, n),
  );
  if (missing.length > 0) {
    throw new ValidationError([...new Set(missing)].map((path) => ({ path, message: "missing" })));
  }
  const fill = (s: string) => s.replace(PLACEHOLDER, (_m, name: string) => vars[name]!);
  const text = fill(body);
  return {
    subject: fill(subject).replace(/\s*[\r\n]+\s*/g, " ").trim(),
    text,
    html: toHtml(text),
  };
}

/** Tenant mail is named after the tenant (or its `mailFromName`); platform mail after the app. */
export async function senderForTenant(
  db: DbOrTx,
  tenantId: string | null,
  mailDomain: string,
  appName = "",
): Promise<{ from: string; replyTo: string }> {
  if (tenantId === null) return buildSender({ displayName: appName, replyTo: "", mailDomain });
  const [tenant] = await db
    .select({ name: schema.tenants.name })
    .from(schema.tenants)
    .where(eq(schema.tenants.id, tenantId));
  if (!tenant) throw new NotFoundError("tenant");
  const settings = await readModuleSettings<{ mailFromName: string; mailReplyTo: string }>(
    db,
    { id: tenantId },
    coreModule,
  );
  return buildSender({
    displayName: settings.mailFromName || tenant.name,
    replyTo: settings.mailReplyTo,
    mailDomain,
  });
}

export type SendTemplateInput = {
  tenantId: string | null;
  key: string;
  to: string;
  cc?: string[];
  vars: Record<string, string>;
  dedupeKey?: string;
  mailDomain: string;
  locale?: Locale;
  /** Ignores the tenant's edited text, From name and Reply-To: built-in text, sent in the app's name. */
  ignoreTenantOverrides?: boolean;
};

export function createMailTemplates(defs: MailTemplateDef[], opts: { appName: string }) {
  const byKey = new Map(defs.map((d) => [d.key, d]));
  const get = (key: string): MailTemplateDef => {
    const def = byKey.get(key);
    if (!def) throw new NotFoundError("mail template");
    return def;
  };
  const tenantScoped = (key: string): MailTemplateDef => {
    const def = get(key);
    if (def.scope !== "tenant") {
      throw new ValidationError([{ path: "key", message: "not_overridable" }]);
    }
    return def;
  };

  async function effective(
    db: DbOrTx,
    tenantId: string | null,
    key: string,
    locale: Locale = "vi",
  ): Promise<{ subject: string; body: string; overridden: boolean }> {
    const def = get(key);
    if (tenantId !== null && def.scope === "tenant") {
      const [row] = await db
        .select({ subject: schema.mailTemplates.subject, body: schema.mailTemplates.body })
        .from(schema.mailTemplates)
        .where(
          and(
            eq(schema.mailTemplates.tenantId, tenantId),
            eq(schema.mailTemplates.key, key),
            eq(schema.mailTemplates.locale, locale),
          ),
        );
      if (row) return { ...row, overridden: true };
    }
    const translated = locale === "vi" ? undefined : def.translations?.[locale];
    return {
      subject: translated?.subject ?? def.defaultSubject,
      body: translated?.body ?? def.defaultBody,
      overridden: false,
    };
  }

  async function save(
    ctx: TenantContext,
    key: string,
    input: { subject: string; body: string },
    locale: Locale = "vi",
  ): Promise<void> {
    assertCan(ctx, "mailTemplates.manage");
    const def = tenantScoped(key);
    const issues: { path: string; message: string }[] = [];
    const check = (field: "subject" | "body", value: string, max: number) => {
      if (value.trim() === "") issues.push({ path: field, message: "required" });
      else if (value.length > max) issues.push({ path: field, message: "too_long" });
      for (const name of placeholdersOf(value)) {
        if (!Object.hasOwn(def.variables, name)) {
          issues.push({ path: field, message: `unknown placeholder: ${name}` });
        }
      }
    };
    check("subject", input.subject, MAX_SUBJECT);
    check("body", input.body, MAX_BODY);
    if (issues.length > 0) throw new ValidationError(issues);

    await ctx.db.transaction(async (tx) => {
      await tx
        .insert(schema.mailTemplates)
        .values({
          tenantId: ctx.tenantId,
          key,
          locale,
          subject: input.subject,
          body: input.body,
          updatedBy: ctx.userId,
        })
        .onConflictDoUpdate({
          target: [schema.mailTemplates.tenantId, schema.mailTemplates.key, schema.mailTemplates.locale],
          set: {
            subject: input.subject,
            body: input.body,
            updatedBy: ctx.userId,
            updatedAt: sql`now()`,
          },
        });
      // The key only: the text is tenant content and stays out of the audit log.
      await audit(tx, actorOf(ctx), {
        action: "template.save",
        targetType: "mail_template",
        targetId: key,
      });
    });
  }

  async function reset(ctx: TenantContext, key: string, locale: Locale = "vi"): Promise<void> {
    assertCan(ctx, "mailTemplates.manage");
    tenantScoped(key);
    await ctx.db.transaction(async (tx) => {
      await tx
        .delete(schema.mailTemplates)
        .where(
          and(
            eq(schema.mailTemplates.tenantId, ctx.tenantId),
            eq(schema.mailTemplates.key, key),
            eq(schema.mailTemplates.locale, locale),
          ),
        );
      await audit(tx, actorOf(ctx), {
        action: "template.reset",
        targetType: "mail_template",
        targetId: key,
      });
    });
  }

  /** Renders before any insert; callers dispatch only after their own transaction commits. */
  async function send(tx: DbOrTx, m: SendTemplateInput): Promise<{ id: string } | null> {
    // Who the mail speaks as; the outbox row stays the tenant's either way.
    const voice = m.ignoreTenantOverrides ? null : m.tenantId;
    const eff = await effective(tx, voice, m.key, m.locale);
    const rendered = renderTemplate(eff.subject, eff.body, m.vars);
    const sender = await senderForTenant(tx, voice, m.mailDomain, opts.appName);
    return enqueueMail(tx, {
      tenantId: m.tenantId,
      kind: m.key,
      ...(m.dedupeKey === undefined ? {} : { dedupeKey: m.dedupeKey }),
      to: m.to,
      ...(m.cc === undefined ? {} : { cc: m.cc }),
      from: sender.from,
      replyTo: sender.replyTo,
      subject: rendered.subject,
      bodyText: rendered.text,
      bodyHtml: rendered.html,
    });
  }

  return { appName: opts.appName, list: () => [...defs], get, effective, save, reset, send };
}

export type MailTemplates = ReturnType<typeof createMailTemplates>;
