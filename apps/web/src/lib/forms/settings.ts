import { z } from "zod";
import { policy } from "@app/app-config";
import { isValidTimezone } from "@app/core";

const role = z.string().refine(policy.isRole, "roleInvalid");

export const roleChangeSchema = z.object({ membershipId: z.string().min(1), role });

export const memberLockSchema = z.object({
  membershipId: z.string().min(1),
  disabled: z.enum(["true", "false"]).transform((v) => v === "true"),
});

export const inviteCreateSchema = z.object({
  email: z.string().trim().pipe(z.email("emailInvalid")),
  role,
});

export const generalSchema = z.object({
  name: z.string().trim().min(1, "tenantNameRequired").max(200, "nameTooLong"),
  timezone: z.string().refine(isValidTimezone, "timezoneInvalid"),
});

