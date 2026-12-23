import { redirect } from "next/navigation";
import { asPlatformActor } from "@app/core";
import { requirePlatformAdmin } from "@/lib/admin-guard";
import { db } from "@/lib/server";

export const dynamic = "force-dynamic";

export default async function PlatformIndexPage() {
  const { userId } = await requirePlatformAdmin();
  await asPlatformActor(db, userId);
  redirect("/platform/tenants");
}
