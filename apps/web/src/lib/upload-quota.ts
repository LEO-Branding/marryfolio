import { DEFAULT_TENANT_QUOTA_BYTES } from "@app/core/files";
import { ConfigError } from "./config-error";

type EnvSource = Record<string, string | undefined>;

// Read lazily, not through loadEnv: build and CI run without it, and a typo must fail the upload, not the boot.
export function tenantUploadQuotaBytes(env: EnvSource = process.env): number {
  const v = env.APP_TENANT_UPLOAD_QUOTA_MB;
  if (v === undefined || v === "") return DEFAULT_TENANT_QUOTA_BYTES;
  if (!/^[1-9][0-9]{0,8}$/.test(v)) {
    throw new ConfigError("APP_TENANT_UPLOAD_QUOTA_MB", "must be a positive whole number of megabytes");
  }
  return Number(v) * 1024 * 1024;
}
