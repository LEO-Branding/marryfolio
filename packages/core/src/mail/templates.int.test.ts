import { randomUUID } from "node:crypto";
import { eq, schema } from "@app/db";
import { afterAll, describe, expect, it } from "vitest";
import { coreModule } from "../core-module.js";
import { ForbiddenError, ValidationError } from "../errors.js";
import type { MailTemplateDef } from "../module.js";
import { updateSettings } from "../settings.js";
import { addMember, closeTestDb, makeTenantCtx, testDb } from "../test/db.js";
import { createMailTemplates, senderForTenant } from "./templates.js";

const db = testDb();
afterAll(closeTestDb);

const DEFS: MailTemplateDef[] = [
  {
    key: "t.greet",
    label: "Greeting",
    scope: "tenant",
    variables: { name: "Recipient", url: "Link" },
    defaultSubject: "Hello {{name}}",
    defaultBody: "Hi {{name}}, open {{url}}",
  },
  {
    key: "t.reset",
    label: "Reset",
    scope: "platform",
    variables: { url: "Link" },
    defaultSubject: "Reset",
    defaultBody: "Go {{url}}",
  },
];
const templates = createMailTemplates(DEFS, { appName: "Test App" });

const outboxRows = (dedupeKey: string) =>
  db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.dedupeKey, dedupeKey));

describe("save", () => {
  it("save rejects unknown placeholder", async () => {
    const ctx = await makeTenantCtx(db);
    const err = await templates
      .save(ctx, "t.greet", { subject: "s", body: "Hi {{foo}}" })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ValidationError);
    expect(JSON.stringify((err as ValidationError).issues)).toContain("foo");
    expect((await templates.effective(db, ctx.tenantId, "t.greet")).overridden).toBe(false);
  });

  it("requires mailTemplates.manage", async () => {
    const admin = await makeTenantCtx(db);
    const member = await addMember(admin, "member");
    await expect(
      templates.save(member, "t.greet", { subject: "s", body: "b" }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("rejects an empty subject or body", async () => {
    const ctx = await makeTenantCtx(db);
    await expect(
      templates.save(ctx, "t.greet", { subject: " ", body: "b" }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      templates.save(ctx, "t.greet", { subject: "s", body: "" }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("platform-scope template cannot be overridden", async () => {
    const ctx = await makeTenantCtx(db);
    await expect(
      templates.save(ctx, "t.reset", { subject: "s", body: "b {{url}}" }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(templates.reset(ctx, "t.reset")).rejects.toBeInstanceOf(ValidationError);
    const rows = await db
      .select()
      .from(schema.mailTemplates)
      .where(eq(schema.mailTemplates.tenantId, ctx.tenantId));
    expect(rows).toEqual([]);
  });
});

describe("effective / reset", () => {
  it("effective returns the override, reset restores the default", async () => {
    const ctx = await makeTenantCtx(db);
    expect(await templates.effective(db, ctx.tenantId, "t.greet")).toEqual({
      subject: "Hello {{name}}",
      body: "Hi {{name}}, open {{url}}",
      overridden: false,
    });
    await templates.save(ctx, "t.greet", { subject: "Yo {{name}}", body: "Custom {{ url }}" });
    await templates.save(ctx, "t.greet", { subject: "Yo2 {{name}}", body: "Custom {{ url }}" });
    expect(await templates.effective(db, ctx.tenantId, "t.greet")).toEqual({
      subject: "Yo2 {{name}}",
      body: "Custom {{ url }}",
      overridden: true,
    });
    await templates.reset(ctx, "t.greet");
    expect((await templates.effective(db, ctx.tenantId, "t.greet")).overridden).toBe(false);
    const audits = await db
      .select()
      .from(schema.auditEvents)
      .where(eq(schema.auditEvents.tenantId, ctx.tenantId));
    expect(audits.map((a) => a.action).sort()).toEqual([
      "template.reset",
      "template.save",
      "template.save",
    ]);
    // Key names only: a mail body never lands in the audit log.
    expect(JSON.stringify(audits.map((a) => a.summary))).not.toContain("Custom");
  });

  it("override is tenant-isolated", async () => {
    const a = await makeTenantCtx(db);
    const b = await makeTenantCtx(db);
    await templates.save(a, "t.greet", { subject: "A only", body: "x" });
    expect((await templates.effective(db, b.tenantId, "t.greet")).subject).toBe("Hello {{name}}");
    expect((await templates.effective(db, null, "t.greet")).overridden).toBe(false);
  });
});

describe("locales", () => {
  const JA = { subject: "こんにちは {{name}}", body: "{{url}} を開いてください" };
  const withJa = createMailTemplates(
    [
      {
        ...DEFS[0]!,
        key: "t.greet.ja",
        translations: { ja: { subject: "JA {{name}}", body: "JA {{url}}" } },
      },
    ],
    { appName: "Test App" },
  );

  it("a ja override does not touch the vi default and reset(ja) deletes only the ja row", async () => {
    const ctx = await makeTenantCtx(db);
    await templates.save(ctx, "t.greet", JA, "ja");
    expect((await templates.effective(db, ctx.tenantId, "t.greet")).overridden).toBe(false);
    expect(await templates.effective(db, ctx.tenantId, "t.greet", "ja")).toEqual({
      ...JA,
      overridden: true,
    });
    await templates.save(ctx, "t.greet", { subject: "vi", body: "vi" });
    await templates.reset(ctx, "t.greet", "ja");
    const rows = await db
      .select()
      .from(schema.mailTemplates)
      .where(eq(schema.mailTemplates.tenantId, ctx.tenantId));
    expect(rows.map((r) => r.locale)).toEqual(["vi"]);
  });

  it("falls back to the vi default when ja has no translation", async () => {
    const ctx = await makeTenantCtx(db);
    expect(await templates.effective(db, ctx.tenantId, "t.greet", "ja")).toEqual({
      subject: "Hello {{name}}",
      body: "Hi {{name}}, open {{url}}",
      overridden: false,
    });
  });

  it("uses the def translation when there is no row", async () => {
    const ctx = await makeTenantCtx(db);
    expect(await withJa.effective(db, ctx.tenantId, "t.greet.ja", "ja")).toEqual({
      subject: "JA {{name}}",
      body: "JA {{url}}",
      overridden: false,
    });
  });

  it("send renders in the requested locale", async () => {
    const ctx = await makeTenantCtx(db);
    await templates.save(ctx, "t.greet", JA, "ja");
    const dedupeKey = `k-${randomUUID()}`;
    await templates.send(db, {
      tenantId: ctx.tenantId,
      key: "t.greet",
      to: "x@example.test",
      vars: { name: "An", url: "https://a.test/x" },
      dedupeKey,
      mailDomain: "mail.example.test",
      locale: "ja",
    });
    const [row] = await outboxRows(dedupeKey);
    expect(row?.subject).toBe("こんにちは An");
  });
});

describe("cross-tenant", () => {
  it("tenant A's save and reset never touch tenant B's override", async () => {
    const a = await makeTenantCtx(db);
    const b = await makeTenantCtx(db);
    await templates.save(b, "t.greet", { subject: "B subject", body: "B body" });
    const rowsOf = (tenantId: string) =>
      db.select().from(schema.mailTemplates).where(eq(schema.mailTemplates.tenantId, tenantId));
    const before = await rowsOf(b.tenantId);

    await templates.save(a, "t.greet", { subject: "A subject", body: "A body" });
    expect(await rowsOf(b.tenantId)).toEqual(before);

    await templates.reset(a, "t.greet");
    expect(await rowsOf(b.tenantId)).toEqual(before);
    expect(await rowsOf(a.tenantId)).toEqual([]);
    expect(await templates.effective(db, b.tenantId, "t.greet")).toEqual({
      subject: "B subject",
      body: "B body",
      overridden: true,
    });
  });
});

describe("send", () => {
  it("send throws on missing variable and enqueues nothing", async () => {
    const ctx = await makeTenantCtx(db);
    const dedupeKey = `k-${randomUUID()}`;
    expect(await outboxRows(dedupeKey)).toHaveLength(0);
    const err = await templates
      .send(db, {
        tenantId: ctx.tenantId,
        key: "t.greet",
        to: "x@example.test",
        vars: { name: "An" },
        dedupeKey,
        mailDomain: "mail.example.test",
      })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ValidationError);
    expect((err as ValidationError).issues).toEqual([{ path: "url", message: "missing" }]);
    expect(await outboxRows(dedupeKey)).toHaveLength(0);
  });

  it("enqueues a rendered mail with the tenant override and sender", async () => {
    const ctx = await makeTenantCtx(db);
    await templates.save(ctx, "t.greet", { subject: "Yo {{name}}", body: "Link: {{url}}" });
    const dedupeKey = `k-${randomUUID()}`;
    const res = await templates.send(db, {
      tenantId: ctx.tenantId,
      key: "t.greet",
      to: "x@example.test",
      vars: { name: "An", url: "https://a.test/x" },
      dedupeKey,
      mailDomain: "mail.example.test",
    });
    expect(res).not.toBeNull();
    const [row] = await outboxRows(dedupeKey);
    expect(row).toMatchObject({
      kind: "t.greet",
      subject: "Yo An",
      bodyText: "Link: https://a.test/x",
      status: "queued",
      tenantId: ctx.tenantId,
    });
    expect(row?.bodyHtml).toContain('<a href="https://a.test/x">');
    expect(row?.fromHeader).toContain("<no-reply@mail.example.test>");
  });

  it("platform mail (null tenant) uses the app name and dedupes", async () => {
    const dedupeKey = `k-${randomUUID()}`;
    const o = {
      tenantId: null,
      key: "t.reset",
      to: "x@example.test",
      vars: { url: "https://a.test/r" },
      dedupeKey,
      mailDomain: "mail.example.test",
    };
    expect(await templates.send(db, o)).not.toBeNull();
    expect(await templates.send(db, o)).toBeNull();
    const [row] = await outboxRows(dedupeKey);
    expect(row?.fromHeader).toBe('"Test App" <no-reply@mail.example.test>');
  });
});

describe("senderForTenant", () => {
  it("senderForTenant uses mailFromName, else the tenant name", async () => {
    const ctx = await makeTenantCtx(db);
    const [t] = await db.select().from(schema.tenants).where(eq(schema.tenants.id, ctx.tenantId));
    expect(await senderForTenant(db, ctx.tenantId, "mail.example.test")).toEqual({
      from: `"${t!.name}" <no-reply@mail.example.test>`,
      replyTo: "no-reply@mail.example.test",
    });
    await updateSettings(ctx, coreModule, { mailFromName: "Acme Co", mailReplyTo: "hi@acme.test" });
    expect(await senderForTenant(db, ctx.tenantId, "mail.example.test")).toEqual({
      from: '"Acme Co" <no-reply@mail.example.test>',
      replyTo: "hi@acme.test",
    });
  });
});
