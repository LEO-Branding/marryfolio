"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { signOut } from "@/lib/auth-client";
import { signOutTarget } from "@/lib/return-path";

// menuItem renders a Radix menu item, so keyboard users reach it with the arrow keys inside a dropdown.
export function SignOutButton({ redirectTo = "/login", menuItem = false }: { redirectTo?: string; menuItem?: boolean } = {}) {
  const router = useRouter();
  const t = useTranslations("auth");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onClick() {
    setLoading(true);
    setError(null);
    try {
      // signOut trả { error } thay vì throw — chỉ điều hướng khi đăng xuất thật sự thành công
      // (cookie còn nguyên mà đã về /login sẽ gây trạng thái nửa vời).
      const { error } = await signOut();
      if (error) {
        setError(t("signOut.failed"));
        return;
      }
      router.push(signOutTarget(redirectTo));
      router.refresh();
    } catch {
      setError(t("signOut.failed"));
    } finally {
      setLoading(false);
    }
  }

  const label = loading ? t("signOut.pending") : t("signOut.label");
  if (menuItem) {
    return (
      <>
        {error && (
          <p role="alert" className="px-2 py-1 text-xs text-destructive">
            {error}
          </p>
        )}
        <DropdownMenuItem
          disabled={loading}
          onSelect={(e) => {
            // Keep the menu open so a failure message stays visible.
            e.preventDefault();
            void onClick();
          }}
        >
          {label}
        </DropdownMenuItem>
      </>
    );
  }

  return (
    <div className="flex items-center gap-2">
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      <button
        onClick={onClick}
        disabled={loading}
        className="min-h-9 rounded-md border border-border px-3 py-1.5 text-sm text-foreground hover:bg-accent disabled:opacity-50"
      >
        {label}
      </button>
    </div>
  );
}
