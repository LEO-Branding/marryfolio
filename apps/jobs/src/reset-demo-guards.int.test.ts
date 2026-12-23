import { randomUUID } from "node:crypto";
import { createAuth } from "@app/auth";
import { eq, schema, sql } from "@app/db";
import { DEMO_JP, DEMO_VN } from "@app/module-wedding/demo";
import type { Logger } from "@app/shared/logger";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDemoTenants as clearDemo } from "./test/demo.js";
import { CLI_JOBS } from "./core-jobs.js";
import { purgeDemoTenant } from "./reset-demo.js";
import { JobFailure } from "./run-job.js";
import { closeTestDb, testDb } from "./test/db.js";

const db = testDb();
afterEach(() => vi.restoreAllMocks());

const PASSWORD = "demo-password-" + "12345";
const demoEnv = {
  DATABASE_URL: process.env.DATABASE_URL,
  BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET,
  BETTER_AUTH_URL: process.env.BETTER_AUTH_URL,
  APP_DEMO_DEPLOYMENT: "1",
  DEMO_GIFT_BANK_NAME: "Vietcombank",
  DEMO_GIFT_BANK_BIN: "970436",
  DEMO_GIFT_ACCOUNT_NUMBER: "0000000000",
  DEMO_GIFT_ACCOUNT_NAME: "NGUYEN VAN A",
  APP_SEED_ALLOWED: "1",
  APP_DEMO_PASSWORD: PASSWORD,
};
const job = CLI_JOBS.find((j) => j.name === "reset-demo")!;
const deps = (env: Record<string, string | undefined>) => ({
  db,
  log: {} as unknown as Logger,
  env,
  mailer: null,
  now: () => new Date(),
});
const silence = () => {
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  return vi.spyOn(console, "error").mockImplementation(() => undefined);
};
const tenantRow = async (slug: string) =>
  (await db.select().from(schema.tenants).where(eq(schema.tenants.slug, slug)))[0];
const guestCount = async (tenantId: string) =>
  (await db.select({ n: sql<number>`count(*)::int` }).from(schema.guests).where(eq(schema.guests.tenantId, tenantId)))[0]!.n;

const clearDemoTenants = () => clearDemo(db);

// A tenant outside the demo list that holds a wedding slug and/or a guest token of the demo datasets.
async function makeHolder(opts: { weddingSlug: string; guestToken?: string }) {
  const hex = randomUUID().slice(0, 8);
  const [t] = await db.insert(schema.tenants).values({ name: "Real", slug: `real-${hex}` }).returning();
  const [w] = await db
    .insert(schema.weddings)
    .values({ tenantId: t!.id, title: "Real", market: "vn", defaultLocale: "vi", slug: opts.weddingSlug, rsvpAskAddress: false })
    .returning();
  if (opts.guestToken) {
    await db.insert(schema.guests).values({ tenantId: t!.id, weddingId: w!.id, displayName: "G", token: opts.guestToken });
  }
  return t!;
}
async function removeHolder(id: string) {
  await db.delete(schema.guests).where(eq(schema.guests.tenantId, id));
  await db.delete(schema.weddings).where(eq(schema.weddings.tenantId, id));
  await db.delete(schema.tenants).where(eq(schema.tenants.id, id));
}

beforeEach(clearDemoTenants);
afterAll(async () => {
  await clearDemoTenants();
  await closeTestDb();
});

describe("reset-demo auth URL", () => {
  it("falls back to APP_BASE_URL when BETTER_AUTH_URL is unset", async () => {
    silence();
    const { BETTER_AUTH_URL: _unused, ...rest } = demoEnv;
    void _unused;
    const result = await job.run(deps({ ...rest, APP_BASE_URL: "https://demo.example.test" }), {});
    expect(result).toEqual({ reset: ["demo-vn", "demo-jp"] });
  });

  it("fails naming both variables when neither is set, and writes nothing", async () => {
    silence();
    await clearDemoTenants();
    const { BETTER_AUTH_URL: _unused, ...rest } = demoEnv;
    void _unused;
    const err = await job.run(deps(rest), {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(JobFailure);
    expect((err as Error).message).toMatch(/BETTER_AUTH_URL/);
    expect((err as Error).message).toMatch(/APP_BASE_URL/);
    expect(await tenantRow("demo-vn")).toBeUndefined();
  });
});

describe("reset-demo pre-check", () => {
  const cases: [string, { weddingSlug: string; guestToken?: string }][] = [
    ["wedding slug", { weddingSlug: DEMO_VN.slug }],
    ["guest token", { weddingSlug: `real-wedding-${randomUUID().slice(0, 8)}`, guestToken: DEMO_JP.tokenOf(DEMO_JP.guests[0]!.key) }],
  ];
  it.each(cases)("fails before any purge when another tenant holds a demo %s", async (_label, holderOpts) => {
    silence();
    await clearDemoTenants();
    // demo-jp exists (and must survive); demo-vn does not exist, so a holder of the VN slug is a real conflict.
    expect(await job.run(deps(demoEnv), {})).toEqual({ reset: ["demo-vn", "demo-jp"] });
    const vn = (await tenantRow("demo-vn"))!;
    const jp = (await tenantRow("demo-jp"))!;
    const before = { vn: await guestCount(vn.id), jp: await guestCount(jp.id) };
    // Explicit precondition: both demo tenants are fully seeded before the holder appears.
    expect(before).toEqual({ vn: DEMO_VN.guests.length, jp: DEMO_JP.guests.length });
    // Free the slug and tokens the holder takes: move them by purging the demo tenant that owns them.
    const owner = holderOpts.guestToken ? jp : vn;
    await purgeDemoTenant(db, owner.id);
    const holder = await makeHolder(holderOpts);
    // The other demo tenant is the one the pre-check must leave alone.
    const other = holderOpts.guestToken ? vn : jp;
    try {
      const err = await job.run(deps(demoEnv), {}).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(JobFailure);
      expect((err as Error).message).toContain(holder.slug);
      expect((await tenantRow(other.slug))?.id).toBe(other.id);
      expect(await guestCount(other.id)).toBe(other === vn ? before.vn : before.jp);
      expect(await tenantRow(owner.slug)).toBeUndefined();
      expect((await tenantRow(holder.slug))?.id).toBe(holder.id);
      expect(
        await db.select({ n: sql<number>`count(*)::int` }).from(schema.weddings).where(eq(schema.weddings.tenantId, holder.id)),
      ).toEqual([{ n: 1 }]);
    } finally {
      await removeHolder(holder.id);
    }
  });
});

describe("reset-demo demo users", () => {
  it("restores the demo password and ends sessions of the demo accounts", async () => {
    silence();
    await clearDemoTenants();
    await job.run(deps(demoEnv), {});
    const auth = createAuth({
      db,
      secret: demoEnv.BETTER_AUTH_SECRET as string,
      baseURL: demoEnv.BETTER_AUTH_URL as string,
    });
    const ctx = await auth.$context;
    const [admin] = await db.select().from(schema.user).where(eq(schema.user.email, "admin@example.com"));
    // A visitor changes the shared password and is signed in.
    await ctx.internalAdapter.updatePassword(admin!.id, await ctx.password.hash("changed-" + "by-a-visitor"));
    await ctx.internalAdapter.createSession(admin!.id);
    expect(await db.select().from(schema.session).where(eq(schema.session.userId, admin!.id))).not.toHaveLength(0);

    await job.run(deps(demoEnv), {});

    expect(await db.select().from(schema.session).where(eq(schema.session.userId, admin!.id))).toHaveLength(0);
    for (const email of ["admin@example.com", "member@example.com", "viewer@example.com"]) {
      const [u] = await db.select().from(schema.user).where(eq(schema.user.email, email));
      const [account] = await db
        .select()
        .from(schema.account)
        .where(eq(schema.account.userId, u!.id));
      expect(account?.providerId).toBe("credential");
      expect(await ctx.password.verify({ hash: account!.password as string, password: PASSWORD })).toBe(true);
    }
    // And through the real sign-in path.
    const signedIn = await auth.api.signInEmail({ body: { email: "admin@example.com", password: PASSWORD } });
    expect(signedIn.user.email).toBe("admin@example.com");
    await expect(
      auth.api.signInEmail({ body: { email: "admin@example.com", password: "changed-" + "by-a-visitor" } }),
    ).rejects.toThrow();
  });
});

describe("reset-demo failures", () => {
  it("keeps going after one tenant fails, then fails the run naming it; the failed tenant is rolled back whole", async () => {
    const errLog = silence();
    await clearDemoTenants();
    await job.run(deps(demoEnv), {});
    const vn = (await tenantRow("demo-vn"))!;
    const jp = (await tenantRow("demo-jp"))!;
    const vnGuests = await guestCount(vn.id);
    // A table the purge cannot discover (no tenant_id column) that still points at demo-vn: the final
    // delete of the tenants row fails with 23503 and the transaction rolls back.
    await db.execute(sql`create table zz_reset_blocker (id serial primary key, tenant_ref uuid references tenants(id))`);
    try {
      await db.execute(sql`insert into zz_reset_blocker (tenant_ref) values (${vn.id})`);
      const err = await job.run(deps(demoEnv), {}).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(JobFailure);
      expect((err as Error).message).toContain("demo-vn");
      expect((err as Error).message).not.toContain("demo-jp");
      // demo-vn untouched, demo-jp was still reset.
      expect((await tenantRow("demo-vn"))?.id).toBe(vn.id);
      expect(await guestCount(vn.id)).toBe(vnGuests);
      const jp2 = (await tenantRow("demo-jp"))!;
      expect(jp2.id).not.toBe(jp.id);
      expect(await guestCount(jp2.id)).toBe(26);
      expect(errLog).toHaveBeenCalled();
    } finally {
      await db.execute(sql`drop table zz_reset_blocker`);
    }
  });
});

describe("reset-demo blobs", () => {
  it("logs once, not per file, when the uploads directory is not mounted", async () => {
    const errLog = silence();
    await clearDemoTenants();
    await job.run(deps(demoEnv), {});
    const vn = (await tenantRow("demo-vn"))!;
    for (let i = 0; i < 2; i++) {
      await db.insert(schema.files).values({
        tenantId: vn.id,
        purpose: "wedding.image",
        originalName: "a.png",
        mime: "image/png",
        sizeBytes: 1,
        sha256: "0".repeat(64),
        storageKey: `${vn.id}/ab/${randomUUID()}`,
      });
    }
    await job.run(deps({ ...demoEnv, DATA_DIR: `/nonexistent-${randomUUID()}` }), {});
    const lines = errLog.mock.calls.map((c) => String(c[0])).filter((l) => l.includes("not mounted"));
    expect(lines).toHaveLength(1);
  });
});
