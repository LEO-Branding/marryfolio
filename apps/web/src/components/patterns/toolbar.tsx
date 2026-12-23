import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { AutoSubmit } from "./auto-submit";

// GET form: filters stay bookmarkable links. Without JS the noscript button applies them.
export function Toolbar({ children, action, applyLabel }: { children: ReactNode; action?: string; applyLabel: string }) {
  return (
    <form method="get" action={action} className="flex flex-wrap items-end gap-3">
      {children}
      <AutoSubmit />
      <noscript>
        <Button type="submit" variant="secondary">
          {applyLabel}
        </Button>
      </noscript>
    </form>
  );
}
