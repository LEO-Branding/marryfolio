import { notFound } from "next/navigation";
import { legalDocument } from "@/components/legal-document";
import { publicSignup } from "@/lib/signup-config";

// The flag is read per request: one image serves deployments with and without public sign-up.
export const dynamic = "force-dynamic";

const SECTIONS = [
  "account",
  "signup",
  "sessions",
  "wedding",
  "guests",
  "access",
  "mail",
  "cookies",
  "retention",
  "rights",
] as const;

export default async function PrivacyPage() {
  if (!publicSignup()) notFound();
  return legalDocument("privacy", SECTIONS);
}
