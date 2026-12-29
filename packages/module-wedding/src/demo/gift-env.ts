import type { GiftAccount } from "../vietqr.js";

/** The demo gift account lives in the environment of the demo deployment only, never in the repo. */
export const DEMO_GIFT_VARS = [
  "DEMO_GIFT_BANK_NAME",
  "DEMO_GIFT_BANK_BIN",
  "DEMO_GIFT_ACCOUNT_NUMBER",
  "DEMO_GIFT_ACCOUNT_NAME",
] as const;

type Env = Record<string, string | undefined>;

// VietQR carries the account name as plain ASCII, so a diacritic would break the payload.
export const GIFT_ACCOUNT_FORMATS: Record<(typeof DEMO_GIFT_VARS)[number], { re: RegExp; hint: string }> = {
  DEMO_GIFT_BANK_NAME: { re: /^.{1,60}$/, hint: "1-60 characters" },
  DEMO_GIFT_BANK_BIN: { re: /^[0-9]{6}$/, hint: "exactly 6 digits" },
  DEMO_GIFT_ACCOUNT_NUMBER: { re: /^[0-9]{4,19}$/, hint: "4-19 digits" },
  DEMO_GIFT_ACCOUNT_NAME: { re: /^(?=.{1,50}$)[A-Z][A-Z ]*$/, hint: "uppercase ASCII letters and spaces, no diacritics" },
};

/**
 * The gift account the demo-vn invitation shows, from DEMO_GIFT_*. Throws (names only, never values) when the set is
 * partial in any mode, or missing or malformed on a demo deployment (APP_DEMO_DEPLOYMENT=1). Returns null when it is
 * not a demo deployment: the account is then ignored even if complete, so local dev, e2e and self-hosted installs keep the
 * template's fictional account.
 */
export function readDemoGiftAccount(env: Env): GiftAccount | null {
  const demo = env.APP_DEMO_DEPLOYMENT === "1";
  const value = (name: string) => (env[name] ?? "").trim();
  const missing = DEMO_GIFT_VARS.filter((n) => value(n) === "");
  if (missing.length === DEMO_GIFT_VARS.length) {
    if (!demo) return null;
    throw new Error(`demo gift account: APP_DEMO_DEPLOYMENT=1 requires ${DEMO_GIFT_VARS.join(", ")}`);
  }
  if (missing.length > 0) {
    throw new Error(`demo gift account: incomplete, missing ${missing.join(", ")}`);
  }
  if (!demo) return null;
  for (const name of DEMO_GIFT_VARS) {
    const f = GIFT_ACCOUNT_FORMATS[name];
    if (!f.re.test(value(name))) throw new Error(`demo gift account: ${name} must be ${f.hint}`);
  }
  return {
    label: "Tài khoản demo",
    bankName: value("DEMO_GIFT_BANK_NAME"),
    bankBin: value("DEMO_GIFT_BANK_BIN"),
    accountNumber: value("DEMO_GIFT_ACCOUNT_NUMBER"),
    accountName: value("DEMO_GIFT_ACCOUNT_NAME"),
    side: "both",
  };
}
