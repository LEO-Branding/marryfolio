import { and, eq, inArray, notInArray, schema, sql, type Db } from "@app/db";
import { DEMO_SEED_LOCK_KEY, DEMO_TENANT_SLUGS, demoDatasetFor, readDemoGiftAccount } from "@app/module-wedding/demo";
import { JobFailure } from "./run-job.js";

// What createTenant gives a tenant without an explicit timezone; picks the Vietnamese dataset.
const DEFAULT_TIMEZONE = "Asia/Ho_Chi_Minh";

export type DemoTenantSpec = { slug: string; name: string; timezone?: string };

// e2e/seed-stack.mjs seeds the same two tenants through the CLI: keep both lists identical.
export const DEMO_TENANTS: readonly DemoTenantSpec[] = [
  { slug: DEMO_TENANT_SLUGS.vn, name: "Demo VN" },
  { slug: DEMO_TENANT_SLUGS.jp, name: "Demo JP", timezone: "Asia/Tokyo" },
];

// The only shape of slug this job will ever delete. A legacy tenant named exactly `demo`, or any real tenant,
// never matches, so a later edit of DEMO_TENANTS cannot point the purge at one.
const DEMO_SLUG_RE = /^demo-[a-z0-9-]+$/;

export function assertDemoSlugs(tenants: readonly DemoTenantSpec[]): void {
  const bad = tenants.filter((t) => !DEMO_SLUG_RE.test(t.slug)).map((t) => JSON.stringify(t.slug));
  if (bad.length > 0) {
    throw new Error(`reset-demo refused: slug ${bad.join(", ")} does not match ${DEMO_SLUG_RE}`);
  }
}

const FK_VIOLATION = "23503";

/** SQLSTATE of a database error, or undefined. drizzle wraps the driver error in a DrizzleQueryError whose `cause` is it. */
export function sqlState(err: unknown): string | undefined {
  for (let e: unknown = err, depth = 0; e && depth < 4; depth++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
    e = (e as { cause?: unknown }).cause;
  }
  return undefined;
}

function isForeignKeyViolation(err: unknown): boolean {
  return sqlState(err) === FK_VIOLATION;
}

/**
 * Deletes one demo tenant and everything it owns, in one transaction, and returns the storage keys of its
 * files so the caller can remove the blobs after the commit.
 *
 * Tables come from information_schema (every public table with a tenant_id column), so a table added later is
 * covered without a code change. Each delete runs in a savepoint: a foreign-key violation (23503) means another
 * table still points at these rows, so that table waits for the next pass. A pass with no progress is an error,
 * and so is a tenants row that is still referenced: the transaction rolls back and nothing is deleted.
 */
export async function purgeDemoTenant(
  db: Db,
  tenantId: string,
  opts: { onPass?: (pass: number, deleted: string[]) => void } = {},
): Promise<string[]> {
  return db.transaction(async (tx) => {
    // Serialise with every other demo purge or reseed on this database: they would lock the same rows in another order.
    await tx.execute(sql`select pg_advisory_xact_lock(${String(DEMO_SEED_LOCK_KEY)}::bigint)`);
    // Re-checked from the row itself, inside the transaction: the id is only trusted once its slug is a demo slug.
    const slugRows = await tx.execute<{ slug: string }>(
      sql`select slug from tenants where id = ${tenantId} for update`,
    );
    const slug = slugRows[0]?.slug;
    if (slug === undefined) throw new Error(`reset-demo refused: tenant ${tenantId} does not exist`);
    if (!DEMO_SLUG_RE.test(slug)) {
      throw new Error(`reset-demo refused: tenant slug ${JSON.stringify(slug)} is not a demo slug`);
    }

    const found = await tx.execute<{ table_name: string }>(
      sql`select c.table_name from information_schema.columns c
          join information_schema.tables t
            on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
          where c.table_schema = 'public' and c.column_name = 'tenant_id' and c.table_name <> 'tenants'
          order by c.table_name`,
    );
    let pending = found.map((r) => r.table_name);

    // Collected before the rows go; the files table is the only place that knows the blob keys.
    const keyRows = pending.includes("files")
      ? await tx.execute<{ storage_key: string }>(sql`select storage_key from files where tenant_id = ${tenantId}`)
      : [];
    const storageKeys = keyRows.map((r) => r.storage_key);

    for (let pass = 1; pending.length > 0; pass++) {
      const waiting: string[] = [];
      const deleted: string[] = [];
      for (const table of pending) {
        try {
          await tx.transaction(async (sp) => {
            await sp.execute(sql`delete from ${sql.identifier(table)} where tenant_id = ${tenantId}`);
          });
          deleted.push(table);
        } catch (err) {
          if (!isForeignKeyViolation(err)) throw err;
          waiting.push(table);
        }
      }
      opts.onPass?.(pass, deleted);
      if (deleted.length === 0) {
        throw new Error(`reset-demo: no progress deleting tenant ${slug}, blocked tables: ${waiting.join(", ")}`);
      }
      pending = waiting;
    }

    await tx.execute(sql`delete from tenants where id = ${tenantId}`);
    return storageKeys;
  });
}

/**
 * Checks the DEMO_GIFT_* account before a job writes anything: required on a demo deployment, an error when only some
 * of the four are set anywhere. Messages name variables, never values.
 */
export function requireDemoGiftEnv(env: Record<string, string | undefined>, job: string): void {
  try {
    readDemoGiftAccount(env);
  } catch (err) {
    throw new JobFailure(`${job} refused: ${(err as Error).message}`);
  }
}

/**
 * Fails a demo deployment whose env cannot run the reset; names only, never values. Returns the URL to give the
 * auth instance: BETTER_AUTH_URL, else APP_BASE_URL (the cron job env has the latter but not the former).
 */
export function requireDemoEnv(env: Record<string, string | undefined>): string {
  if (env.APP_SEED_ALLOWED !== "1") throw new JobFailure("reset-demo refused: APP_SEED_ALLOWED is not 1");
  for (const name of ["APP_DEMO_PASSWORD", "BETTER_AUTH_SECRET"]) {
    if (!env[name]) throw new JobFailure(`reset-demo refused: ${name} is not set`);
  }
  const url = env.BETTER_AUTH_URL || env.APP_BASE_URL;
  if (!url) throw new JobFailure("reset-demo refused: neither BETTER_AUTH_URL nor APP_BASE_URL is set");
  return url;
}

/**
 * Fails, before anything is deleted, when a tenant outside the demo list holds a wedding slug or a guest token of
 * the demo datasets. Both are globally unique, so the reseed would silently give the demo tenant no wedding (or fail
 * halfway) after its old data was already purged.
 */
export async function assertNoForeignHolders(db: Db, tenants: readonly DemoTenantSpec[]): Promise<void> {
  const datasets = tenants.map((t) => demoDatasetFor(t.timezone ?? DEFAULT_TIMEZONE));
  const slugs = datasets.map((d) => d.slug);
  const tokens = datasets.flatMap((d) => d.guests.map((g) => d.tokenOf(g.key)));
  const own = tenants.map((t) => t.slug);
  const weddings = await db
    .select({ tenant: schema.tenants.slug, what: schema.weddings.slug })
    .from(schema.weddings)
    .innerJoin(schema.tenants, eq(schema.tenants.id, schema.weddings.tenantId))
    .where(and(inArray(schema.weddings.slug, slugs), notInArray(schema.tenants.slug, own)));
  const guests = await db
    .select({ tenant: schema.tenants.slug })
    .from(schema.guests)
    .innerJoin(schema.tenants, eq(schema.tenants.id, schema.guests.tenantId))
    .where(and(inArray(schema.guests.token, tokens), notInArray(schema.tenants.slug, own)));
  const holders = [
    ...weddings.map((w) => `${w.tenant} (wedding slug ${w.what})`),
    ...[...new Set(guests.map((g) => g.tenant))].map((t) => `${t} (demo guest token)`),
  ];
  if (holders.length > 0) {
    throw new JobFailure(`reset-demo refused: tenant outside the demo list holds demo data: ${holders.join(", ")}`);
  }
}
