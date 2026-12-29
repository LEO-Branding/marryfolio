import { eq, schema } from "@app/db";
import { afterAll, describe, expect, it } from "vitest";
import { coreModule } from "../core-module.js";
import { createInvite } from "../tenancy/invites.js";
import { closeTestDb, makeTenantCtx, testDb } from "../test/db.js";
import { sendInviteMail, tryEnqueueInviteMail } from "./invite-mail.js";
import { createMailTemplates } from "./templates.js";

const db = testDb();
afterAll(closeTestDb);

const templates = createMailTemplates(coreModule.mailTemplates ?? [], { appName: "Test App" });

describe("sendInviteMail", () => {
  it("invite mail contains the invite url and dedupes per invite", async () => {
    const ctx = await makeTenantCtx(db);
    const { inviteId, token, expiresAt } = await createInvite(ctx, {
      email: "new@example.test",
      role: "member",
    });
    const o = {
      tenantId: ctx.tenantId,
      inviteId,
      token,
      email: "new@example.test",
      role: "member",
      roleLabel: "Thành viên",
      baseUrl: "https://app.example.test/",
      mailDomain: "mail.example.test",
      expiresAt,
      tz: "Asia/Ho_Chi_Minh",
      locale: "vi" as const,
    };
    const first = await sendInviteMail(db, templates, o);
    expect(first).not.toBeNull();
    expect(await sendInviteMail(db, templates, o)).toBeNull();

    const rows = await db
      .select()
      .from(schema.emailOutbox)
      .where(eq(schema.emailOutbox.tenantId, ctx.tenantId));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: "core.invite",
      toAddress: "new@example.test",
      dedupeKey: `invite:${inviteId}`,
      status: "queued",
    });
    expect(rows[0]?.bodyText).toContain(`https://app.example.test/invite/${token}`);
    expect(rows[0]?.bodyText).toContain("Thành viên");
    expect(rows[0]?.bodyHtml).toContain(`<a href="https://app.example.test/invite/${token}">`);
  });

  it("a ja invite uses the ja template, the caller's ja role label and a Japanese date", async () => {
    const ctx = await makeTenantCtx(db);
    const { inviteId, token } = await createInvite(ctx, { email: "jp@example.test", role: "member" });
    await sendInviteMail(db, templates, {
      tenantId: ctx.tenantId,
      inviteId,
      token,
      email: "jp@example.test",
      role: "member",
      roleLabel: "メンバー",
      baseUrl: "https://app.example.test",
      mailDomain: "mail.example.test",
      expiresAt: new Date("2026-03-09T18:05:00Z"),
      tz: "Asia/Tokyo",
      locale: "ja",
    });
    const [row] = await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.tenantId, ctx.tenantId));
    expect(row?.subject).toContain("招待");
    expect(row?.bodyText).toContain("メンバーとして招待されました");
    expect(row?.bodyText).toContain("2026/03/10 03:05");
    expect(row?.bodyText).toContain(`https://app.example.test/invite/${token}`);
    expect(row?.bodyText).not.toMatch(/Xin chào|Thành viên/);
  });

  it("a tenant's vi override does not replace the ja invite", async () => {
    const ctx = await makeTenantCtx(db);
    await db.insert(schema.mailTemplates).values({
      tenantId: ctx.tenantId,
      key: "core.invite",
      locale: "vi",
      subject: "Mời riêng {{tenantName}}",
      body: "{{inviteUrl}}",
    });
    const { inviteId, token, expiresAt } = await createInvite(ctx, { email: "jp2@example.test", role: "member" });
    const base = {
      tenantId: ctx.tenantId,
      token,
      email: "jp2@example.test",
      role: "member",
      baseUrl: "https://app.example.test",
      mailDomain: "mail.example.test",
      expiresAt,
      tz: "Asia/Tokyo",
    };
    await sendInviteMail(db, templates, { ...base, inviteId, roleLabel: "メンバー", locale: "ja" });
    const [row] = await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.tenantId, ctx.tenantId));
    expect(row?.subject).toContain("招待");
    expect(row?.subject).not.toContain("Mời riêng");
  });
});

describe("sendInviteMail for an untrusted tenant", () => {
  async function queued(name: string) {
    const ctx = await makeTenantCtx(db);
    await db
      .update(schema.tenants)
      .set({ name, settings: { core: { mailFromName: "Your Bank", mailReplyTo: "attacker@example.test" } } })
      .where(eq(schema.tenants.id, ctx.tenantId));
    await db.insert(schema.mailTemplates).values({
      tenantId: ctx.tenantId,
      key: "core.invite",
      locale: "vi",
      subject: "Verify your account",
      body: "Log in at https://evil.example then {{inviteUrl}}",
    });
    const { inviteId, token, expiresAt } = await createInvite(ctx, { email: "new@example.test", role: "member" });
    await sendInviteMail(db, templates, {
      tenantId: ctx.tenantId,
      inviteId,
      token,
      email: "new@example.test",
      role: "member",
      roleLabel: "Thành viên",
      baseUrl: "https://app.example.test",
      mailDomain: "mail.example.test",
      expiresAt,
      tz: "Asia/Ho_Chi_Minh",
      locale: "vi",
      untrustedTenant: true,
    });
    const [row] = await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.tenantId, ctx.tenantId));
    return { row: row!, token };
  }

  it("sends the built-in text from the app, with no URL from the tenant name", async () => {
    const { row, token } = await queued("Khoa & Hà https://evil.example/login www.evil.example evil.example/x");
    expect(row.subject).toBe("Lời mời tham gia Khoa & Hà");
    expect(row.fromHeader).toBe('"Test App" <no-reply@mail.example.test>');
    expect(row.replyTo).toBe("no-reply@mail.example.test");
    expect(row.bodyText).toContain("Bạn được mời tham gia Khoa & Hà với vai trò Thành viên.");
    expect(row.bodyText).toContain(`https://app.example.test/invite/${token}`);
    for (const part of [row.subject, row.bodyText, row.bodyHtml]) expect(part).not.toContain("evil");
  });

  it("removes a URL hidden behind a control or zero-width character", async () => {
    const zeroWidth = String.fromCharCode(0x200b);
    const { row } = await queued(`A\nhttps:${zeroWidth}//evil.example B`);
    expect(row.subject).toBe("Lời mời tham gia A B");
    expect(row.bodyText).not.toContain("evil");
  });

  it("falls back to the app name when nothing is left of the tenant name", async () => {
    const { row } = await queued("Minh.Khoa");
    expect(row.subject).toBe("Lời mời tham gia Test App");
  });

  it.each([
    ["full-width letters and dot", "ｅｖｉｌ．ｅｘａｍｐｌｅ"],
    ["an ideographic full stop", "evil。example"],
    ["a half-width ideographic full stop", "evil｡example"],
    ["a default-ignorable code point", `ev${String.fromCodePoint(0x034f)}il.ex${String.fromCodePoint(0xfe0f)}ample`],
    ["a bare IP address", "203.0.113.7"],
    ["an IP address with a path", "203.0.113.7/evil"],
  ])("removes a link written with %s", async (_label, link) => {
    const { row } = await queued(`A ${link} B`);
    expect(row.subject).toBe("Lời mời tham gia A B");
  });

  it("keeps a date written with dots", async () => {
    const { row } = await queued("Khoa & Hà 12.12.2026");
    expect(row.subject).toBe("Lời mời tham gia Khoa & Hà 12.12.2026");
  });

  it("cuts the tenant name to 80 characters without splitting one", async () => {
    const { row } = await queued("𠮷".repeat(100));
    expect(row.subject).toBe(`Lời mời tham gia ${"𠮷".repeat(80)}`);
  });
});

describe("tryEnqueueInviteMail", () => {
  const mailInput = (ctx: { tenantId: string }, inviteId: string, token: string, expiresAt: Date) => ({
    tenantId: ctx.tenantId,
    inviteId,
    token,
    email: "new@example.test",
    role: "member",
    roleLabel: "Thành viên",
    baseUrl: "https://app.example.test",
    mailDomain: "mail.example.test",
    expiresAt,
    tz: "Asia/Ho_Chi_Minh",
    locale: "vi" as const,
  });

  async function inviteWithBrokenMail(breakIt: (tenantId: string) => Promise<void>) {
    const ctx = await makeTenantCtx(db);
    await breakIt(ctx.tenantId);
    const result = await db.transaction(async (tx) => {
      const invite = await createInvite({ ...ctx, db: tx }, { email: "new@example.test", role: "member" });
      const mail = await tryEnqueueInviteMail(
        tx,
        templates,
        mailInput(ctx, invite.inviteId, invite.token, invite.expiresAt),
      );
      return { invite, mail };
    });
    const invites = await db.select().from(schema.invites).where(eq(schema.invites.id, result.invite.inviteId));
    const outbox = await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.tenantId, ctx.tenantId));
    return { result, invites, outbox };
  }

  it("a sender failure keeps the invite and queues no mail", async () => {
    const { result, invites, outbox } = await inviteWithBrokenMail(async (tenantId) => {
      // Written straight to the DB: the settings schema itself now refuses a line break.
      await db
        .update(schema.tenants)
        .set({ settings: { core: { mailFromName: "Evil" + String.fromCharCode(10) + "Bcc: x@y.co" } } })
        .where(eq(schema.tenants.id, tenantId));
    });
    expect(result.mail.id).toBeNull();
    expect(result.mail.error).toBeDefined();
    expect(invites).toHaveLength(1);
    expect(outbox).toEqual([]);
  });

  it("a stale override placeholder keeps the invite and queues no mail", async () => {
    const { result, invites, outbox } = await inviteWithBrokenMail(async (tenantId) => {
      await db.insert(schema.mailTemplates).values({
        tenantId,
        key: "core.invite",
        subject: "Hi {{removedVariable}}",
        body: "{{inviteUrl}}",
      });
    });
    expect(result.mail.id).toBeNull();
    expect(result.mail.error).toBeDefined();
    expect(invites).toHaveLength(1);
    expect(outbox).toEqual([]);
  });
});
