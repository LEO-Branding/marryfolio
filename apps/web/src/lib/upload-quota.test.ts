import { describe, expect, it } from "vitest";
import { tenantUploadQuotaBytes } from "./upload-quota";

describe("tenantUploadQuotaBytes", () => {
  it("defaults to 2048 MB when unset or blank", () => {
    expect(tenantUploadQuotaBytes({})).toBe(2048 * 1024 * 1024);
    expect(tenantUploadQuotaBytes({ APP_TENANT_UPLOAD_QUOTA_MB: "" })).toBe(2048 * 1024 * 1024);
  });
  it("reads a positive integer of megabytes", () => {
    expect(tenantUploadQuotaBytes({ APP_TENANT_UPLOAD_QUOTA_MB: "10" })).toBe(10 * 1024 * 1024);
  });
  it.each(["0", "-5", "1.5", "abc", "10MB", "0010"])("rejects %s", (v) => {
    expect(() => tenantUploadQuotaBytes({ APP_TENANT_UPLOAD_QUOTA_MB: v })).toThrow(/APP_TENANT_UPLOAD_QUOTA_MB/);
  });
});
