import { notFound } from "next/navigation";
import { legalDocument } from "@/components/legal-document";
import { publicSignup } from "@/lib/signup-config";

// The flag is read per request: one image serves deployments with and without public sign-up.
export const dynamic = "force-dynamic";

const SECTIONS = [
  "service",
  "account",
  "content",
  "guests",
  "use",
  "suspension",
  "closing",
  "availability",
  "changes",
] as const;

export default async function TermsPage() {
  if (!publicSignup()) notFound();
  return legalDocument("terms", SECTIONS);
}
