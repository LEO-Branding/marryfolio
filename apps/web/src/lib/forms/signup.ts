import { z } from "zod";

// Messages are `errors.fields` keys. Core trusts these bounds, so they are checked before it is called.
export const signupRequestSchema = z.object({
  email: z.string().trim().max(254, "emailInvalid").pipe(z.email("emailInvalid")),
  terms: z.literal("on", "termsRequired"),
});

export const signupCompleteSchema = z.object({
  token: z.string().min(1),
  name: z.string().trim().min(1, "personNameRequired").max(200, "nameTooLong"),
  password: z.string().min(10, "passwordTooShort").max(128, "passwordTooLong"),
  workspaceName: z.string().trim().min(1, "tenantNameRequired").max(80, "workspaceNameTooLong"),
  country: z.enum(["vn", "jp"], "countryInvalid"),
});
