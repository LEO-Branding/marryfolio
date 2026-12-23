import { randomUUID } from "node:crypto";
import { eq, inArray, schema, sql } from "@app/db";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDemoTenants as clearDemo } from "./test/demo.js";
import { CLI_JOBS } from "./core-jobs.js";
import { main } from "./main.js";
import { purgeDemoTenant } from "./reset-demo.js";
import { JobFailure } from "./run-job.js";
import { closeTestDb, testDb } from "./test/db.js";
import type { Logger } from "@app/shared/logger";

const db = testDb();
afterEach(() => vi.restoreAllMocks());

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
  APP_DEMO_PASSWORD: "demo-password-" + "12345",
};
// What a non-demo production job container carries: no demo variable at all.
const plainEnv = { DATABASE_URL: process.env.DATABASE_URL };

const job = CLI_JOBS.find((j) => j.name === "reset-demo")!;
const deps = (env: Record<string, string | undefined>) => ({
  db,
  log: { info: () => undefined, warn: () => undefined, error: () => undefined } as unknown as Logger,
  env,
  mailer: null,
  now: () => new Date(),
});

function capture() {
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
}

const tenantRow = async (slug: string) =>
  (await db.select().from(schema.tenants).where(eq(schema.tenants.slug, slug)))[0];

async function counts(tenantId: string) {
  const [guests] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.guests).where(eq(schema.guests.tenantId, tenantId));
  const [budget] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.budgetItems).where(eq(schema.budgetItems.tenantId, tenantId));
  const [gifts] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.giftEntries).where(eq(schema.giftEntries.tenantId, tenantId));
  return { guests: guests!.n, budget: budget!.n, gifts: gifts!.n };
}

// Count and content hash of every tenant-scoped table, so "untouched" means byte-identical, not just same size.
async function fingerprint(tenantId: string): Promise<Record<string, string>> {
  const tables = await db.execute<{ table_name: string }>(
    sql`select table_name from information_schema.columns
        where table_schema = 'public' and column_name = 'tenant_id' and table_name <> 'tenants' order by 1`,
  );
  const out: Record<string, string> = {};
  for (const { table_name } of tables) {
    const rows = await db.execute<{ n: number; h: string }>(
      sql`select count(*)::int as n, md5(coalesce(string_agg(t::text, '|' order by t::text), '')) as h
          from ${sql.identifier(table_name)} t where tenant_id = ${tenantId}`,
    );
    out[table_name] = `${rows[0]!.n}:${rows[0]!.h}`;
  }
  const [t] = await db.execute<{ h: string }>(sql`select md5(t::text) as h from tenants t where id = ${tenantId}`);
  out.tenants = t!.h;
  return out;
}

async function removeRealTenant(id: string) {
  await db.delete(schema.budgetItems).where(eq(schema.budgetItems.tenantId, id));
  await db.delete(schema.budgetCategories).where(eq(schema.budgetCategories.tenantId, id));
  await db.delete(schema.guests).where(eq(schema.guests.tenantId, id));
  await db.delete(schema.weddings).where(eq(schema.weddings.tenantId, id));
  await db.delete(schema.memberships).where(eq(schema.memberships.tenantId, id));
  await db.delete(schema.tenants).where(eq(schema.tenants.id, id));
}

const clearDemoTenants = () => clearDemo(db);

// The wedding slug and guest tokens are global, so any leftover demo-* tenant (including the random ones other test
// files seed) would keep the demo wedding away from the tenants under test: every test starts from a cleared state.
beforeEach(clearDemoTenants);
afterAll(async () => {
  await clearDemoTenants();
  await closeTestDb();
});

describe("reset-demo on a deployment that is not a demo", () => {
  it("is a clean no-op without any demo variable and writes nothing", async () => {
    capture();
    // Scoped to the rows reset-demo could create: other packages' DB tests share this database and add tenants concurrently.
    const demoRows = async () => ({
      tenants: await db.select({ id: schema.tenants.id }).from(schema.tenants).where(inArray(schema.tenants.slug, ["demo-vn", "demo-jp"])),
      weddings: await db
        .select({ id: schema.weddings.id })
        .from(schema.weddings)
        .where(inArray(schema.weddings.slug, ["minhkhoa-thuha", "kenta-misaki"])),
    });
    const before = await demoRows();
    const result = await job.run(deps(plainEnv), {});
    expect(result).toEqual({ skipped: "not a demo deployment" });
    expect(await demoRows()).toEqual(before);
    expect(await tenantRow("demo-vn")).toBeUndefined();
  });

  it("any value but 1 counts as not a demo", async () => {
    capture();
    expect(await job.run(deps({ ...plainEnv, APP_DEMO_DEPLOYMENT: "0" }), {})).toEqual({
      skipped: "not a demo deployment",
    });
    expect(await job.run(deps({ ...plainEnv, APP_DEMO_DEPLOYMENT: "" }), {})).toEqual({
      skipped: "not a demo deployment",
    });
  });

  it("exits 0 through main, so cron never raises an ops alert", async () => {
    capture();
    const alert = vi.fn(async () => undefined);
    expect(await main(["reset-demo"], plainEnv, alert)).toBe(0);
    expect(alert).not.toHaveBeenCalled();
  });
});

describe("reset-demo on a misconfigured demo", () => {
  it.each(["APP_SEED_ALLOWED", "APP_DEMO_PASSWORD", "BETTER_AUTH_SECRET", "BETTER_AUTH_URL"])(
    "fails naming %s, never its value, and writes nothing",
    async (name) => {
      capture();
      const env = { ...demoEnv, [name]: name === "APP_SEED_ALLOWED" ? "0" : "" };
      const err = await job.run(deps(env), {}).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(JobFailure);
      expect((err as Error).message).toContain(name);
      expect((err as Error).message).not.toContain(demoEnv.APP_DEMO_PASSWORD);
      expect(await tenantRow("demo-vn")).toBeUndefined();
    },
  );
});

describe("reset-demo gift account", () => {
  const GIFT_VARS = ["DEMO_GIFT_BANK_NAME", "DEMO_GIFT_BANK_BIN", "DEMO_GIFT_ACCOUNT_NUMBER", "DEMO_GIFT_ACCOUNT_NAME"] as const;

  it.each(GIFT_VARS)("fails naming %s before deleting anything when it is missing", async (name) => {
    capture();
    expect(await main(["seed-demo", "--tenant-slug", "demo-vn", "--tenant-name", "Demo VN"], demoEnv)).toBe(0);
    const before = await tenantRow("demo-vn");
    const err = await job.run(deps({ ...demoEnv, [name]: "" }), {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(JobFailure);
    expect((err as Error).message).toContain(name);
    expect((await tenantRow("demo-vn"))?.id).toBe(before!.id);
  });

  it("fails on a malformed value without echoing it", async () => {
    capture();
    const err = await job.run(deps({ ...demoEnv, DEMO_GIFT_BANK_BIN: "12x456" }), {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(JobFailure);
    expect((err as Error).message).toContain("DEMO_GIFT_BANK_BIN");
    expect((err as Error).message).not.toContain("12x456");
    expect(await tenantRow("demo-vn")).toBeUndefined();
  });

  it("puts the configured account on the demo-vn invitation and none on demo-jp", async () => {
    capture();
    await job.run(deps(demoEnv), {});
    const contentOf = async (slug: string) =>
      JSON.stringify((await db.select().from(schema.weddings).where(eq(schema.weddings.slug, slug)))[0]!.publishedContent);
    expect(await contentOf("minhkhoa-thuha")).toContain("0000000000");
    expect(await contentOf("kenta-misaki")).not.toContain("0000000000");
  });
});

describe("reset-demo on a demo deployment", () => {
  it("rebuilds exactly the two demo tenants and leaves every other tenant byte-identical", async () => {
    capture();
    expect(await main(["seed-demo", "--tenant-slug", "demo-vn", "--tenant-name", "Demo VN"], demoEnv)).toBe(0);
    expect(
      await main(["seed-demo", "--tenant-slug", "demo-jp", "--tenant-name", "Demo JP", "--timezone", "Asia/Tokyo"], demoEnv),
    ).toBe(0);
    const vn = (await tenantRow("demo-vn"))!;
    const jp = (await tenantRow("demo-jp"))!;
    const seeded = { vn: await counts(vn.id), jp: await counts(jp.id) };
    expect(seeded.vn).toMatchObject({ guests: 24, budget: 7, gifts: expect.any(Number) });
    expect(seeded.jp).toMatchObject({ guests: 26, budget: 6, gifts: expect.any(Number) });

    // An unrelated tenant with real-looking rows, including a global-unique token and wedding slug.
    const hex = randomUUID().slice(0, 8);
    const [real] = await db.insert(schema.tenants).values({ name: `Real ${hex}`, slug: `real-${hex}` }).returning();
    const [wedding] = await db
      .insert(schema.weddings)
      .values({ tenantId: real!.id, title: "Real wedding", market: "vn", defaultLocale: "vi", slug: `real-wedding-${hex}`, rsvpAskAddress: false })
      .returning();
    await db.insert(schema.guests).values(
      [1, 2, 3].map((i) => ({
        tenantId: real!.id,
        weddingId: wedding!.id,
        displayName: `Guest ${i}`,
        token: `real-${hex}-token-${i}`,
      })),
    );
    const [cat] = await db
      .insert(schema.budgetCategories)
      .values({ tenantId: real!.id, weddingId: wedding!.id, name: "Venue" })
      .returning();
    await db.insert(schema.budgetItems).values({ tenantId: real!.id, categoryId: cat!.id, title: "Hall" });
    const realBefore = await fingerprint(real!.id);

    // Visitors' edits during the day: a guest gone, a budget item and a gift entry added.
    const [guest] = await db.select().from(schema.guests).where(eq(schema.guests.tenantId, vn.id)).limit(1);
    await db.delete(schema.rsvpResponses).where(eq(schema.rsvpResponses.guestId, guest!.id));
    await db.delete(schema.rsvpEventAnswers).where(eq(schema.rsvpEventAnswers.guestId, guest!.id));
    await db.delete(schema.guestEvents).where(eq(schema.guestEvents.guestId, guest!.id));
    await db.delete(schema.giftEntries).where(eq(schema.giftEntries.guestId, guest!.id));
    await db.delete(schema.guests).where(eq(schema.guests.id, guest!.id));
    const [vnCat] = await db.select().from(schema.budgetCategories).where(eq(schema.budgetCategories.tenantId, vn.id)).limit(1);
    await db.insert(schema.budgetItems).values({ tenantId: vn.id, categoryId: vnCat!.id, title: "Added by a visitor" });
    await db.insert(schema.giftEntries).values({
      tenantId: vn.id,
      weddingId: vnCat!.weddingId,
      amount: 500000,
      currency: "VND",
      method: "cash",
      source: "manual",
    });
    expect((await counts(vn.id)).guests).toBe(23);

    try {
      expect(await main(["reset-demo"], demoEnv)).toBe(0);

      const vn2 = (await tenantRow("demo-vn"))!;
      const jp2 = (await tenantRow("demo-jp"))!;
      expect(vn2.id).not.toBe(vn.id);
      expect(jp2.id).not.toBe(jp.id);
      expect(vn2.name).toBe("Demo VN");
      expect(jp2.name).toBe("Demo JP");
      expect(jp2.timezone).toBe("Asia/Tokyo");
      expect(await counts(vn2.id)).toEqual(seeded.vn);
      expect(await counts(jp2.id)).toEqual(seeded.jp);
      // The old rows are gone, not just shadowed.
      expect(await counts(vn.id)).toEqual({ guests: 0, budget: 0, gifts: 0 });
      expect(await db.select().from(schema.tenants).where(eq(schema.tenants.id, vn.id))).toHaveLength(0);

      // Global users survive and are members of both new tenants.
      for (const tenant of [vn2, jp2]) {
        const members = await db
          .select({ email: schema.user.email })
          .from(schema.memberships)
          .innerJoin(schema.user, eq(schema.user.id, schema.memberships.userId))
          .where(eq(schema.memberships.tenantId, tenant.id));
        expect(members.map((m) => m.email)).toContain("admin@example.com");
      }
      expect(await fingerprint(real!.id)).toEqual(realBefore);
    } finally {
      await removeRealTenant(real!.id);
    }
  });

  it("dates both weddings two months ahead of the reset, while seed-demo keeps the fixed dates", async () => {
    capture();
    const firstDay = async () => {
      const rows = await db
        .select({ slug: schema.tenants.slug, kind: schema.weddingEvents.kind, startsAt: schema.weddingEvents.startsAt })
        .from(schema.weddingEvents)
        .innerJoin(schema.tenants, eq(schema.tenants.id, schema.weddingEvents.tenantId))
        .where(inArray(schema.tenants.slug, ["demo-vn", "demo-jp"]));
      const on = (kind: string) => rows.find((r) => r.kind === kind)?.startsAt.toISOString();
      return [on("vn_thanh_hon"), on("jp_kyoshiki")];
    };
    expect(await main(["seed-demo", "--tenant-slug", "demo-vn", "--tenant-name", "Demo VN"], demoEnv)).toBe(0);
    expect((await firstDay())[0]).toBe("2026-12-19T03:30:00.000Z");
    // The nightly run at 19:00 UTC is already the next day in both markets.
    await job.run({ ...deps(demoEnv), now: () => new Date("2027-11-10T19:00:00Z") }, {});
    expect(await firstDay()).toEqual(["2028-01-08T03:30:00.000Z", "2028-01-08T02:00:00.000Z"]);
  });

  it("works twice in a row", async () => {
    capture();
    expect(await main(["reset-demo"], demoEnv)).toBe(0);
    const first = (await tenantRow("demo-vn"))!;
    expect(await main(["reset-demo"], demoEnv)).toBe(0);
    const second = (await tenantRow("demo-vn"))!;
    expect(second.id).not.toBe(first.id);
    expect((await counts(second.id)).guests).toBe(24);
  });

  it("seeds a demo tenant that does not exist yet, and returns the reset slugs", async () => {
    capture();
    await clearDemoTenants();
    expect(await tenantRow("demo-vn")).toBeUndefined();
    expect(await job.run(deps(demoEnv), {})).toEqual({ reset: ["demo-vn", "demo-jp"] });
    expect((await counts((await tenantRow("demo-vn"))!.id)).guests).toBe(24);
    expect((await counts((await tenantRow("demo-jp"))!.id)).guests).toBe(26);
  });

  it("a demo tenant dropped while the other exists still works", async () => {
    capture();
    // Own precondition: both demo tenants exist, then one is dropped.
    expect(await main(["reset-demo"], demoEnv)).toBe(0);
    await purgeDemoTenant(db, (await tenantRow("demo-jp"))!.id);
    expect(await tenantRow("demo-jp")).toBeUndefined();
    expect(await tenantRow("demo-vn")).toBeDefined();
    expect(await main(["reset-demo"], demoEnv)).toBe(0);
    expect((await counts((await tenantRow("demo-jp"))!.id)).guests).toBe(26);
  });
});

describe("purgeDemoTenant", () => {
  it("refuses a tenant whose slug is not a demo slug and deletes nothing", async () => {
    const hex = randomUUID().slice(0, 8);
    const [real] = await db.insert(schema.tenants).values({ name: "Real", slug: `real-${hex}` }).returning();
    try {
      await expect(purgeDemoTenant(db, real!.id)).rejects.toThrow(/refus/i);
      expect(await tenantRow(`real-${hex}`)).toBeDefined();
    } finally {
      await db.delete(schema.tenants).where(eq(schema.tenants.id, real!.id));
    }
  });

  it("refuses a legacy-style tenant whose slug only starts like demo", async () => {
    // A unique slug, so the test never depends on whether a tenant named exactly `demo` exists in this database.
    const slug = `legacy-demo-${randomUUID().slice(0, 8)}`;
    const [legacy] = await db.insert(schema.tenants).values({ name: "Legacy", slug }).returning();
    try {
      await expect(purgeDemoTenant(db, legacy!.id)).rejects.toThrow(/refus/i);
      expect(await db.select().from(schema.tenants).where(eq(schema.tenants.id, legacy!.id))).toHaveLength(1);
    } finally {
      await db.delete(schema.tenants).where(eq(schema.tenants.id, legacy!.id));
    }
  });

  it("returns the storage keys of the tenant's files and removes the rows", async () => {
    capture();
    expect(await main(["seed-demo", "--tenant-slug", "demo-vn", "--tenant-name", "Demo VN"], demoEnv)).toBe(0);
    const t = (await tenantRow("demo-vn"))!;
    const key = `${t.id}/ab/${randomUUID()}`;
    await db.insert(schema.files).values({
      tenantId: t.id,
      purpose: "wedding.image",
      originalName: "a.png",
      mime: "image/png",
      sizeBytes: 1,
      sha256: "0".repeat(64),
      storageKey: key,
    });
    const keys = await purgeDemoTenant(db, t.id);
    expect(keys).toEqual([key]);
    expect(await tenantRow("demo-vn")).toBeUndefined();
  });
});
