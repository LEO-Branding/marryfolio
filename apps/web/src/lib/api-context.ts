import "server-only";
import path from "node:path";
import { entitlements, filePurposeById, policy } from "@app/app-config";
import { UnauthorizedError } from "@app/auth";
import { resolveContext, type TenantContext } from "@app/core";
import { LocalDiskStorage, type FileDeps } from "@app/core/files";
import { auth, db, env, logger } from "@/lib/server";
import { tenantUploadQuotaBytes } from "@/lib/upload-quota";
import { sessionRefOf } from "@/lib/context";

/**
 * Session -> tenant membership for route handlers. Unlike getContext it never redirects: it throws
 * UnauthorizedError (no session, banned user) or ForbiddenError(no_membership), which
 * apiErrorResponse turns into JSON 401/403.
 */
export async function apiContext(req: Request): Promise<TenantContext> {
  const session = await auth.api.getSession({ headers: req.headers });
  if (!session || session.user.banned) throw new UnauthorizedError("Not authenticated");
  return resolveContext(db, policy, sessionRefOf(session), entitlements);
}

export const fileDeps: FileDeps = {
  storage: new LocalDiskStorage(path.join(env.DATA_DIR, "uploads")),
  purposeById: filePurposeById,
  quotaBytes: () => tenantUploadQuotaBytes(),
  log: logger,
};
