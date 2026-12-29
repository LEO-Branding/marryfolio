import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { messagesFor } from "@/lib/i18n";
import { inviteSchema } from "./invite";
import { tenantCreateSchema, tenantRenameSchema, userBanSchema } from "./platform";
import { signupCompleteSchema, signupRequestSchema } from "./signup";
import { generalSchema, inviteCreateSchema, roleChangeSchema } from "./settings";

// These schemas' messages are `errors.fields` keys that schemaFailure translates; a plain sentence would reach a
// Japanese user untranslated.
const bad: [string, z.ZodType, Record<string, unknown>][] = [
  ["invite", inviteSchema, { token: "t", name: " ", password: "short" }],
  ["invite long", inviteSchema, { token: "t", name: "A", password: "x".repeat(129) }],
  ["tenant create", tenantCreateSchema, { name: "", slug: "", timezone: "Mars/Base", adminEmail: "no" }],
  ["tenant create long", tenantCreateSchema, { name: "x".repeat(201), slug: "x".repeat(64), timezone: "UTC", adminEmail: "a@b.test" }],
  ["tenant create slug", tenantCreateSchema, { name: "A", slug: "A B", timezone: "UTC", adminEmail: "a@b.test" }],
  ["tenant rename", tenantRenameSchema, { tenantId: "00000000-0000-4000-8000-000000000000", name: " " }],
  ["ban", userBanSchema, { userId: "u", reason: " " }],
  ["ban long", userBanSchema, { userId: "u", reason: "x".repeat(501) }],
  ["general", generalSchema, { name: "", timezone: "Mars/Base" }],
  ["invite create", inviteCreateSchema, { email: "no", role: "root" }],
  ["role change", roleChangeSchema, { membershipId: "m", role: "owner" }],
  ["signup request", signupRequestSchema, { email: "no" }],
  ["signup", signupCompleteSchema, { token: "t", name: " ", password: "short", workspaceName: " ", country: "us" }],
  [
    "signup long",
    signupCompleteSchema,
    { token: "t", name: "x".repeat(201), password: "x".repeat(129), workspaceName: "x".repeat(81), country: "vn" },
  ],
];

describe("form schema messages", () => {
  it.each(bad)("%s: every message is a key with vi and ja text", (_name, schema, input) => {
    const issues = schema.safeParse(input).error?.issues ?? [];
    expect(issues.length).toBeGreaterThan(0);
    for (const locale of ["vi", "ja"] as const) {
      const fields: Record<string, string> = messagesFor(locale).errors.fields;
      for (const issue of issues) {
        // Ids and hidden fields fail with zod's own text; only user-entered fields carry a key.
        if (["token", "tenantId", "userId", "membershipId"].includes(String(issue.path[0]))) continue;
        expect(fields[issue.message], `${String(issue.path[0])}: ${issue.message}`).toBeTruthy();
      }
    }
  });
});
