import { ForbiddenError } from "./errors.js";
import type { ModuleDefinition } from "./module.js";
import type { DbOrTx, TenantContext } from "./tenancy/context.js";

/**
 * What a tenant may use beyond its role: the role matrix says who may act, entitlements say whether the
 * tenant has the feature at all. A provider that cannot answer must throw; a failure is never "no".
 */
export interface Entitlements {
  has(scope: { db: DbOrTx; tenantId: string }, feature: string): Promise<boolean>;
}

/** Downloading an export as XLSX; CSV never needs it. */
export const CORE_XLSX_EXPORT = "core.xlsxExport";

/** The default of a context built without a provider: fail closed. */
export const DENY_ALL_ENTITLEMENTS: Entitlements = { has: async () => false };

/** Every tenant has exactly the declared features; an id no module declares is denied. */
export function createCommunityEntitlements(features: readonly string[]): Entitlements {
  const declared = new Set(features);
  return { has: async (_scope, feature) => declared.has(feature) };
}

export function featuresOf(mods: readonly ModuleDefinition<string>[]): string[] {
  return mods.flatMap((m) => m.features ?? []);
}

export function hasFeature(ctx: TenantContext, feature: string): Promise<boolean> {
  return ctx.entitlements.has({ db: ctx.db, tenantId: ctx.tenantId }, feature);
}

export async function requireFeature(ctx: TenantContext, feature: string): Promise<void> {
  if (!(await hasFeature(ctx, feature))) throw new ForbiddenError("feature_not_in_plan");
}
