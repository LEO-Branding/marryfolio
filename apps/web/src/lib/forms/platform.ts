import { z } from "zod";
import { isValidTimezone } from "@app/core";

export const tenantCreateSchema = z.object({
  name: z.string().trim().min(1, "tenantNameRequired").max(200, "nameTooLong"),
  slug: z
    .string()
    .trim()
    .min(1, "slugRequired")
    .max(63, "slugTooLong")
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "slugFormat"),
  timezone: z.string().refine(isValidTimezone, "timezoneInvalid"),
  adminEmail: z.string().trim().pipe(z.email("emailInvalid")),
});

export const tenantRenameSchema = z.object({
  tenantId: z.uuid(),
  name: z.string().trim().min(1, "tenantNameRequired").max(200, "nameTooLong"),
});

export const tenantReinviteSchema = z.object({ tenantId: z.uuid(), locale: z.enum(["vi", "ja"]) });

/** The mail language a tenant's admin most likely reads: Tokyo workspaces get Japanese, the rest Vietnamese. */
export function inviteLocaleForTimezone(timezone: string): "vi" | "ja" {
  return timezone === "Asia/Tokyo" ? "ja" : "vi";
}

const reason = z.string().trim().min(1, "reasonRequired").max(500, "reasonTooLong");

export const tenantSuspendSchema = z.object({ tenantId: z.uuid(), reason });
export const tenantUnsuspendSchema = z.object({ tenantId: z.uuid() });

export const userBanSchema = z.object({ userId: z.string().min(1), reason });
export const userUnbanSchema = userBanSchema;
