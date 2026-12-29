import { safeErr, type Entitlements } from "@app/core";
import type { Db } from "@app/db";
import { GIFTS_GUEST_QR } from "@app/module-wedding";
import { createLogger } from "@app/shared/logger";

const log = createLogger({ version: process.env.APP_VERSION ?? "dev", sha: process.env.GIT_SHA ?? "local" });

/**
 * Whether a published `/g/` page may show the guest's own gift QR. The one place where a provider that cannot answer
 * counts as "no": a guest's invitation stays up and shows the couple's shared QR.
 */
export async function guestQrAllowed(db: Db, entitlements: Entitlements, tenantId: string): Promise<boolean> {
  try {
    return await entitlements.has({ db, tenantId }, GIFTS_GUEST_QR);
  } catch (err) {
    log.error({ err: safeErr(err), tenantId }, "guest qr plan check failed");
    return false;
  }
}
