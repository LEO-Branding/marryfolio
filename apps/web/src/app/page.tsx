import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { editionHome } from "@/lib/edition-home";
import { auth } from "@/lib/server";

// The flags are read per request: one image serves deployments with and without a home page.
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return (await editionHome()?.metadata()) ?? {};
}

export default async function Home() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (session) redirect("/overview");
  const home = editionHome();
  if (!home) redirect("/login");
  return <home.Page />;
}
