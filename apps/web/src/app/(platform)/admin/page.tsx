import { redirect } from "next/navigation";
import { requirePlatformAdmin } from "@/lib/admin-guard";

export default async function AdminIndexPage() {
  await requirePlatformAdmin();
  redirect("/admin/ops");
}
