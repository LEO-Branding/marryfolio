import { randomUUID } from "node:crypto";
import { policy } from "@app/app-config";
import { peekInvite } from "@app/core";
import { eq, schema } from "@app/db";
import type { Logger } from "@app/shared/logger";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { CLI_JOBS } from "./core-jobs.js";
import { main } from "./main.js";
import { closeTestDb, testDb } from "./test/db.js";
import { clearDemoTenants } from "./test/demo.js";

const db = testDb();
// The seed-demo tests below commit random demo-<hex> tenants that hold the global demo wedding slugs; remove them
// (through the production purge, under the shared lock) so they never starve another test file's demo tenants.
afterAll(async () => {
  await clearDemoTenants(db);
  await closeTestDb();
});
afterEach(() => vi.restoreAllMocks());

const env = {
  DATABASE_URL: process.env.DATABASE_URL,
  BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET,
  BETTER_AUTH_URL: process.env.BETTER_AUTH_URL,
  APP_BASE_URL: "https://app.example.test/",
  APP_SEED_ALLOWED: "1",
  APP_DEMO_PASSWORD: "demo-password-" + "12345",
};

function capture() {
  const out: string[] = [];
  vi.spyOn(console, "log").mockImplementation((...a) => void out.push(a.join(" ")));
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  return out;
}

describe("bootstrap", () => {
  it("prints an invite URL whose token peekInvite accepts, with role admin", async () => {
    const out = capture();
    const slug = `boot-${randomUUID().slice(0, 8)}`;
    const email = `${slug}@example.test`;
    const code = await main(
      ["bootstrap", "--tenant-name", "Boot Co", "--tenant-slug", slug, "--admin-email", email],
      env,
    );
    expect(code).toBe(0);
    const url = out.find((l) => l.startsWith("https://app.example.test/invite/"));
    expect(url).toBeDefined();
    const token = url!.split("/invite/")[1]!;
    expect(await peekInvite(db, token)).toMatchObject({
      tenantName: "Boot Co",
      role: "admin",
      email,
    });
  });

  it("bootstrap writes tenant.create with a null actor", async () => {
    capture();
    const slug = `boot-${randomUUID().slice(0, 8)}`;
    await main(
      [
        "bootstrap",
        "--tenant-name",
        "Boot Co",
        "--tenant-slug",
        slug,
        "--admin-email",
        `${slug}@example.test`,
      ],
      env,
    );
    const [tenant] = await db.select().from(schema.tenants).where(eq(schema.tenants.slug, slug));
    const rows = await db
      .select()
      .from(schema.auditEvents)
      .where(eq(schema.auditEvents.tenantId, tenant!.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: "tenant.create",
      actorUserId: null,
      targetType: "tenant",
      targetId: tenant!.id,
      summary: { slug },
    });
  });

  it("does not store the invite token in job_runs", async () => {
    const out = capture();
    const slug = `boot-${randomUUID().slice(0, 8)}`;
    await main(
      [
        "bootstrap",
        "--tenant-name",
        "Boot Co",
        "--tenant-slug",
        slug,
        "--admin-email",
        `${slug}@example.test`,
      ],
      env,
    );
    const token = out.find((l) => l.includes("/invite/"))!.split("/invite/")[1]!;
    const rows = await db
      .select({ summary: schema.jobRuns.summary })
      .from(schema.jobRuns)
      .where(eq(schema.jobRuns.job, "bootstrap"));
    expect(JSON.stringify(rows)).not.toContain(token);
  });
});

describe("bootstrap mail", () => {
  const mailEnv = { ...env, APP_MAIL_DRY_RUN: "1", APP_MAIL_DOMAIN: "mail.example.test" };

  it("bootstrap enqueues core.invite when a mailer is configured, and always prints the link", async () => {
    const out = capture();
    const slug = `boot-${randomUUID().slice(0, 8)}`;
    const email = `${slug}@example.test`;
    const code = await main(
      ["bootstrap", "--tenant-name", "Boot Co", "--tenant-slug", slug, "--admin-email", email],
      mailEnv,
    );
    expect(code).toBe(0);
    const url = out.find((l) => l.startsWith("https://app.example.test/invite/"));
    expect(url).toBeDefined();
    const token = url!.split("/invite/")[1]!;
    const [tenant] = await db.select().from(schema.tenants).where(eq(schema.tenants.slug, slug));
    const rows = await db
      .select()
      .from(schema.emailOutbox)
      .where(eq(schema.emailOutbox.tenantId, tenant!.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "core.invite", toAddress: email });
    // Dispatched in-process after the commit: the dry-run mailer has accepted it and the body is gone.
    expect(rows[0]).toMatchObject({ status: "sent", bodyText: "" });
    const summaries = await db
      .select({ summary: schema.jobRuns.summary })
      .from(schema.jobRuns)
      .where(eq(schema.jobRuns.job, "bootstrap"));
    expect(JSON.stringify(summaries)).not.toContain(token);
  });

  it("a malformed RESEND_API_KEY still creates the tenant and prints the link", async () => {
    const out = capture();
    const slug = `boot-${randomUUID().slice(0, 8)}`;
    const code = await main(
      ["bootstrap", "--tenant-name", "Boot Co", "--tenant-slug", slug, "--admin-email", `${slug}@example.test`],
      { ...env, RESEND_API_KEY: "re_bad key", APP_MAIL_DOMAIN: "mail.example.test" },
    );
    expect(code).toBe(0);
    expect(out.some((l) => l.includes("/invite/"))).toBe(true);
    const [tenant] = await db.select().from(schema.tenants).where(eq(schema.tenants.slug, slug));
    expect(tenant).toBeDefined();
    expect(
      await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.tenantId, tenant!.id)),
    ).toEqual([]);
  });

  it("a failing invite mail leaves the tenant and invite and still prints the link", async () => {
    const out = capture();
    const slug = `boot-${randomUUID().slice(0, 8)}`;
    // A line break in the tenant name makes buildSender throw, so the mail cannot be queued.
    const code = await main(
      ["bootstrap", "--tenant-name", "Boot" + String.fromCharCode(10) + "Co", "--tenant-slug", slug, "--admin-email", `${slug}@example.test`],
      { ...env, APP_MAIL_DRY_RUN: "1", APP_MAIL_DOMAIN: "mail.example.test" },
    );
    expect(code).toBe(0);
    expect(out.some((l) => l.includes("/invite/"))).toBe(true);
    const [tenant] = await db.select().from(schema.tenants).where(eq(schema.tenants.slug, slug));
    expect(tenant).toBeDefined();
    expect(
      await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.tenantId, tenant!.id)),
    ).toEqual([]);
  });

  it("sends no mail without a mailer but still prints the link", async () => {
    const out = capture();
    const slug = `boot-${randomUUID().slice(0, 8)}`;
    const code = await main(
      ["bootstrap", "--tenant-name", "Boot Co", "--tenant-slug", slug, "--admin-email", `${slug}@example.test`],
      env,
    );
    expect(code).toBe(0);
    expect(out.some((l) => l.includes("/invite/"))).toBe(true);
    const [tenant] = await db.select().from(schema.tenants).where(eq(schema.tenants.slug, slug));
    expect(
      await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.tenantId, tenant!.id)),
    ).toEqual([]);
  });
});

describe("promote-platform-admin", () => {
  it("promote-platform-admin sets role", async () => {
    capture();
    const id = randomUUID();
    const email = `promote-${id}@example.test`;
    await db.insert(schema.user).values({ id, name: "P", email, emailVerified: false });
    expect(await main(["promote-platform-admin", "--email", email.toUpperCase()], env)).toBe(0);
    const [row] = await db.select().from(schema.user).where(eq(schema.user.id, id));
    expect(row?.role).toBe("admin");
  });

  it("promote-platform-admin unknown email exits 1", async () => {
    capture();
    const code = await main(
      ["promote-platform-admin", "--email", `nobody-${randomUUID()}@example.test`],
      env,
    );
    expect(code).toBe(1);
  });
});

describe("seed-demo", () => {
  it("twice leaves one tenant and one membership per demo user", async () => {
    capture();
    const slug = `demo-${randomUUID().slice(0, 8)}`;
    expect(await main(["seed-demo", "--tenant-slug", slug], env)).toBe(0);
    expect(await main(["seed-demo", "--tenant-slug", slug], env)).toBe(0);
    const tenants = await db.select().from(schema.tenants).where(eq(schema.tenants.slug, slug));
    expect(tenants).toHaveLength(1);
    const tenant = tenants[0]!;
    expect(tenant.name).toBe("Demo");
    expect(tenant.timezone).toBe("Asia/Ho_Chi_Minh");
    const members = await db
      .select({ email: schema.user.email, role: schema.memberships.role })
      .from(schema.memberships)
      .innerJoin(schema.user, eq(schema.user.id, schema.memberships.userId))
      .where(eq(schema.memberships.tenantId, tenant.id));
    expect(members.sort((a, b) => a.email.localeCompare(b.email))).toEqual([
      { email: "admin@example.com", role: "admin" },
      { email: "member@example.com", role: "member" },
      { email: "viewer@example.com", role: "viewer" },
    ]);
    // One user per role of the policy, each holding exactly that role.
    expect(members.map((m) => m.role).sort()).toEqual([...policy.roles].sort());
    expect(members.every((m) => m.email === `${m.role}@example.com`)).toBe(true);
  });

  it("takes the tenant name and timezone from the flags, and ignores them on an existing tenant", async () => {
    capture();
    const slug = `demo-${randomUUID().slice(0, 8)}`;
    const flags = ["--tenant-name", "Demo JP (test)", "--timezone", "Asia/Tokyo"];
    expect(await main(["seed-demo", "--tenant-slug", slug, ...flags], env)).toBe(0);
    const [tenant] = await db.select().from(schema.tenants).where(eq(schema.tenants.slug, slug));
    expect(tenant?.name).toBe("Demo JP (test)");
    expect(tenant?.timezone).toBe("Asia/Tokyo");
    expect(
      await main(["seed-demo", "--tenant-slug", slug, "--tenant-name", "Other", "--timezone", "UTC"], env),
    ).toBe(0);
    const [again] = await db.select().from(schema.tenants).where(eq(schema.tenants.slug, slug));
    expect(again?.name).toBe("Demo JP (test)");
    expect(again?.timezone).toBe("Asia/Tokyo");
  });

  describe("demo gift account", () => {
    const gift = {
      DEMO_GIFT_BANK_NAME: "Vietcombank",
      DEMO_GIFT_BANK_BIN: "970436",
      DEMO_GIFT_ACCOUNT_NUMBER: "0000000000",
      DEMO_GIFT_ACCOUNT_NAME: "NGUYEN VAN A",
    };
    const seed = CLI_JOBS.find((j) => j.name === "seed-demo")!;
    const run = (extra: Record<string, string>, slug: string) =>
      seed.run({ db, log: {} as Logger, env: { ...env, ...extra }, mailer: null, now: () => new Date() }, { "tenant-slug": slug });
    const tenantCount = async (slug: string) =>
      (await db.select().from(schema.tenants).where(eq(schema.tenants.slug, slug))).length;

    it("a demo deployment without the account fails naming the variable and writes nothing", async () => {
      capture();
      const slug = `demo-${randomUUID().slice(0, 8)}`;
      await expect(run({ APP_DEMO_DEPLOYMENT: "1" }, slug)).rejects.toThrow(/DEMO_GIFT_BANK_NAME/);
      expect(await tenantCount(slug)).toBe(0);
    });

    it("a partial set fails even when it is not a demo deployment, and writes nothing", async () => {
      capture();
      const slug = `demo-${randomUUID().slice(0, 8)}`;
      await expect(run({ DEMO_GIFT_BANK_BIN: "970436" }, slug)).rejects.toThrow(/DEMO_GIFT_BANK_NAME/);
      expect(await tenantCount(slug)).toBe(0);
    });

    it("a demo deployment puts the account on demo-vn only, not on another slug", async () => {
      capture();
      await clearDemoTenants(db);
      const slug = `demo-${randomUUID().slice(0, 8)}`;
      await run({ ...gift, APP_DEMO_DEPLOYMENT: "1" }, slug);
      const [w] = await db.select().from(schema.weddings).where(eq(schema.weddings.slug, "minhkhoa-thuha"));
      expect(w).toBeDefined();
      expect(JSON.stringify(w!.publishedContent)).not.toContain("0000000000");
      await clearDemoTenants(db);
      await run({ ...gift, APP_DEMO_DEPLOYMENT: "1" }, "demo-vn");
      const [vn] = await db.select().from(schema.weddings).where(eq(schema.weddings.slug, "minhkhoa-thuha"));
      expect(JSON.stringify(vn!.publishedContent)).toContain("0000000000");
      await clearDemoTenants(db);
    });

    it("a complete set is ignored when it is not a demo deployment", async () => {
      capture();
      const slug = `demo-${randomUUID().slice(0, 8)}`;
      await expect(run(gift, slug)).resolves.toMatchObject({ seeded: true });
    });
  });

  it("refuses without APP_SEED_ALLOWED=1 and writes nothing", async () => {
    capture();
    const slug = `demo-${randomUUID().slice(0, 8)}`;
    const seed = CLI_JOBS.find((j) => j.name === "seed-demo")!;
    const deps = {
      db,
      log: {} as Logger,
      env: { ...env, APP_SEED_ALLOWED: "0" },
      mailer: null,
      now: () => new Date(),
    };
    await expect(seed.run(deps, { "tenant-slug": slug })).rejects.toThrow(/APP_SEED_ALLOWED/);
    const rows = await db.select().from(schema.tenants).where(eq(schema.tenants.slug, slug));
    expect(rows).toHaveLength(0);
  });
});
