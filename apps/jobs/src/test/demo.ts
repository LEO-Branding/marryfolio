import { schema, sql, type Db } from "@app/db";
import { DEMO_JP, DEMO_VN } from "@app/module-wedding/demo";
import { inArray } from "@app/db";
import { purgeDemoTenant } from "../reset-demo.js";

/**
 * Removes every demo-* tenant (the two demo tenants and the random demo-<hex> ones other tests commit), through the
 * production purge, so it takes the shared advisory lock. The demo wedding slugs and guest tokens are global: a
 * leftover holder would leave the next demo tenant without a wedding.
 */
export async function clearDemoTenants(db: Db): Promise<void> {
  const rows = await db.select({ id: schema.tenants.id }).from(schema.tenants).where(sql`${schema.tenants.slug} like 'demo-%'`);
  for (const r of rows) await purgeDemoTenant(db, r.id);
  // Explicit precondition: nothing at all (not even a tenant outside demo-*) holds a demo wedding slug.
  const holders = await db
    .select({ slug: schema.weddings.slug })
    .from(schema.weddings)
    .where(inArray(schema.weddings.slug, [DEMO_VN.slug, DEMO_JP.slug]));
  if (holders.length > 0) {
    throw new Error(`test precondition failed: demo wedding slug still held by a tenant outside demo-*: ${holders.map((h) => h.slug).join(", ")}`);
  }
}
