"use client";
import { useTransition } from "react";
import { useTranslations } from "next-intl";
import { switchTenantAction } from "@/app/(app)/actions";

export function WorkspaceSelect({
  tenants,
  activeTenantId,
}: {
  tenants: { tenantId: string; name: string }[];
  activeTenantId: string;
}) {
  const t = useTranslations("auth");
  const [pending, startTransition] = useTransition();
  if (tenants.length <= 1) return null;

  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="text-muted-foreground">{t("shell.workspace")}</span>
      <select
        value={activeTenantId}
        disabled={pending}
        onChange={(e) => {
          const tenantId = e.target.value;
          startTransition(() => switchTenantAction(tenantId));
        }}
        className="h-9 max-md:h-11 min-w-0 rounded-md border border-input bg-background px-2 text-sm text-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-50"
      >
        {tenants.map((tenant) => (
          <option key={tenant.tenantId} value={tenant.tenantId}>
            {tenant.name}
          </option>
        ))}
      </select>
    </label>
  );
}
