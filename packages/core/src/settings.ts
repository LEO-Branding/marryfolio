import { eq, schema, sql } from "@app/db";
import { actorOf, audit } from "./audit.js";
import { InvalidSettingsError, NotFoundError, ValidationError } from "./errors.js";
import type { ModuleDefinition } from "./module.js";
import { assertCan, type DbOrTx, type TenantContext } from "./tenancy/context.js";

function settingsOf(mod: ModuleDefinition<string>) {
  if (!mod.settings) throw new Error(`module ${mod.id} declares no settings`);
  return mod.settings;
}

async function storedSlice(
  db: DbOrTx,
  tenantId: string,
  modId: string,
): Promise<Record<string, unknown>> {
  const [row] = await db
    .select({ settings: schema.tenants.settings })
    .from(schema.tenants)
    .where(eq(schema.tenants.id, tenantId));
  if (!row) throw new NotFoundError("tenant");
  const slice = row.settings[modId];
  return slice && typeof slice === "object" && !Array.isArray(slice)
    ? (slice as Record<string, unknown>)
    : {};
}

/**
 * Module settings for a tenant: defaults overlaid by the stored slice, validated by the module's schema.
 * No permission check, so jobs can use it; pages go through getSettings.
 */
export async function readModuleSettings<T>(
  db: DbOrTx,
  tenant: { id: string },
  mod: ModuleDefinition<string>,
): Promise<T> {
  const { schema: zodSchema, defaults } = settingsOf(mod);
  const stored = await storedSlice(db, tenant.id, mod.id);
  const parsed = zodSchema.safeParse({ ...defaults, ...stored });
  if (!parsed.success) throw new InvalidSettingsError(mod.id, { cause: parsed.error });
  return parsed.data as T;
}

// Reading needs no permission: pages show settings to anyone in the tenant.
export function getSettings<T>(ctx: TenantContext, mod: ModuleDefinition<string>): Promise<T> {
  return readModuleSettings<T>(ctx.db, { id: ctx.tenantId }, mod);
}

export async function updateSettings(
  ctx: TenantContext,
  mod: ModuleDefinition<string>,
  patch: Record<string, unknown>,
): Promise<void> {
  assertCan(ctx, "settings.manage");
  const { schema: zodSchema, defaults } = settingsOf(mod);
  await ctx.db.transaction(async (tx) => {
    // Lock the row so two concurrent patches to one tenant cannot overwrite each other's merge.
    await tx.execute(sql`select 1 from ${schema.tenants} where id = ${ctx.tenantId} for update`);
    const stored = await storedSlice(tx, ctx.tenantId, mod.id);
    const parsed = zodSchema.safeParse({ ...defaults, ...stored, ...patch });
    if (!parsed.success) {
      throw new ValidationError(
        parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      );
    }
    // The module id is a bound parameter inside array[], never interpolated into a path literal.
    await tx
      .update(schema.tenants)
      .set({
        settings: sql`jsonb_set(${schema.tenants.settings}, array[${mod.id}]::text[], ${JSON.stringify(parsed.data)}::jsonb, true)`,
        updatedAt: sql`now()`,
      })
      .where(eq(schema.tenants.id, ctx.tenantId));
    // Key names only: values may hold addresses or other tenant data.
    await audit(tx, actorOf(ctx), {
      action: "settings.update",
      summary: { module: mod.id, keys: Object.keys(patch) },
    });
  });
}
