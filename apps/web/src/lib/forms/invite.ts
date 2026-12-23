import { z } from "zod";

// min 10 is stricter than better-auth's default (8); max matches its default 128. Checked here
// so a bad length is caught before the invite is claimed (core maps the auth failure to ValidationError as a backstop).
// No email field: the invite fixes the account email. An existing account accepts without a
// password (it must be signed in), so this schema is only for the new-account form.
const newAccountSchema = z.object({
  token: z.string().min(1),
  name: z.string().trim().min(1, "personNameRequired"),
  password: z
    .string()
    .min(10, "passwordTooShort")
    .max(128, "passwordTooLong"),
});

export const inviteSchema = newAccountSchema;
