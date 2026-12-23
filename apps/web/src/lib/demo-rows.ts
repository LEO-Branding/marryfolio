import type { TenantContext } from "@app/core";
import { count, eq, schema } from "@app/db";
import { DemoRefusal, demoMode } from "./demo-mode";

/** Rows of one kind a demo tenant may hold; the seed has 24 guests at most. Pages list every row, and visitors cannot delete. */
export const DEMO_MAX_ROWS = 200;

const TABLES = {
  guests: schema.guests,
  budgetCategories: schema.budgetCategories,
  budgetItems: schema.budgetItems,
  scheduleItems: schema.scheduleItems,
  giftEntries: schema.giftEntries,
};

/** Call before an open action adds `adding` rows: one script must not make a page unusable until the nightly reset. */
export async function assertDemoRoom(ctx: TenantContext, kind: keyof typeof TABLES, adding = 1): Promise<void> {
  if (!demoMode()) return;
  const table = TABLES[kind];
  const [row] = await ctx.db.select({ n: count() }).from(table).where(eq(table.tenantId, ctx.tenantId));
  if ((row?.n ?? 0) + adding > DEMO_MAX_ROWS) throw new DemoRefusal("full");
}
