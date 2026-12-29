import { loadEnv } from "@app/shared/env";

export type LegalDetails = {
  name: string;
  address: string;
  email: string;
  phone: string | null;
  /** YYYY-MM-DD. */
  effectiveDate: string;
};

/** Read per request: one image serves deployments with and without public sign-up. */
export function publicSignup(): boolean {
  return process.env.APP_PUBLIC_SIGNUP === "1";
}

/** The operator shown on the legal pages. Only meaningful, and only allowed, while public sign-up is on. */
export function legalDetails(): LegalDetails {
  if (!publicSignup()) throw new Error("legal details exist only when APP_PUBLIC_SIGNUP is 1");
  // loadEnv has already refused a missing name, address, mail or date.
  const env = loadEnv();
  return {
    name: env.LEGAL_SELLER_NAME!,
    address: env.LEGAL_SELLER_ADDRESS!,
    email: env.LEGAL_SELLER_EMAIL!,
    phone: env.LEGAL_SELLER_PHONE?.trim() || null,
    effectiveDate: env.LEGAL_EFFECTIVE_DATE!,
  };
}
