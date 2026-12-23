import { and, eq, isNull, schema } from "@app/db";
import { actorOf, audit } from "../audit.js";
import type { DbOrTx, TenantContext } from "../tenancy/context.js";

/**
 * Marks a live file of the tenant deleted and audits it, inside the caller's transaction. No policy
 * check: the caller has already authorised the action. Returns false when nothing was live (gone,
 * foreign tenant, or already deleted), so a concurrent delete is never audited twice. The blob stays.
 */
export async function softDeleteFileRow(tx: DbOrTx, ctx: TenantContext, fileId: string): Promise<boolean> {
  const f = schema.files;
  const [gone] = await tx
    .update(f)
    .set({ deletedAt: new Date() })
    .where(and(eq(f.id, fileId), eq(f.tenantId, ctx.tenantId), isNull(f.deletedAt)))
    .returning({ purpose: f.purpose });
  if (!gone) return false;
  await audit(tx, actorOf(ctx), {
    action: "file.delete",
    targetType: "file",
    targetId: fileId,
    summary: { purpose: gone.purpose },
  });
  return true;
}
