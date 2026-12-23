import { inArray, schema, type Db } from "@app/db";
import { createLogger, type Logger } from "@app/shared/logger";
import { errorText, safeErr } from "../safe-err.js";

export interface JobTenant {
  id: string;
  slug: string;
  timezone: string;
}

/**
 * Runs `fn` for each tenant, sequentially. A throwing tenant is recorded and never stops the rest,
 * so one broken tenant cannot starve the others. `tenantIds` restricts the set (tests share the DB).
 */
export async function forEachTenant(
  db: Db,
  fn: (t: JobTenant) => Promise<void>,
  opts?: { tenantIds?: string[]; log?: Pick<Logger, "error"> },
): Promise<{ ok: number; failed: { tenantId: string; error: string }[] }> {
  const ids = opts?.tenantIds;
  if (ids && ids.length === 0) return { ok: 0, failed: [] };
  const t = schema.tenants;
  const query = db.select({ id: t.id, slug: t.slug, timezone: t.timezone }).from(t);
  const tenants = await (ids ? query.where(inArray(t.id, ids)) : query).orderBy(t.createdAt, t.id);
  // The returned/stored error is sanitized; message and stack of the real cause only survive in this log.
  const log =
    opts?.log ??
    createLogger({
      version: process.env.APP_VERSION ?? "dev",
      sha: process.env.GIT_SHA ?? "local",
      name: "for-each-tenant",
    });
  let ok = 0;
  const failed: { tenantId: string; error: string }[] = [];
  for (const tenant of tenants) {
    try {
      await fn(tenant);
      ok++;
    } catch (err) {
      log.error({ tenantId: tenant.id, err: safeErr(err) }, "tenant job step failed");
      failed.push({ tenantId: tenant.id, error: errorText(err) });
    }
  }
  return { ok, failed };
}
