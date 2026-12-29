import { notFound } from "next/navigation";
import { legalDocument } from "@/components/legal-document";
import { publicSignup } from "@/lib/signup-config";

// The flag is read per request: one image serves deployments with and without public sign-up.
export const dynamic = "force-dynamic";

export default async function LegalPage() {
  if (!publicSignup()) notFound();
  return legalDocument("operator");
}
