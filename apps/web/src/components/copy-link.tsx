"use client";
import { Check, Copy } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/** A copy icon button; the readonly field stays in the DOM, visually hidden until a copy fails, then shown so the link can be selected by hand. */
export function CopyLink({ link }: { link: string }) {
  const t = useTranslations("guests");
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setState("copied");
    } catch {
      setState("failed");
    }
  }

  const label = state === "copied" ? t("copied") : t("copy");
  return (
    <div className="flex items-center gap-2">
      <input
        readOnly
        // Hidden until a copy fails; out of the tab order so keyboard users meet no invisible stop.
        tabIndex={state === "failed" ? undefined : -1}
        value={link}
        onFocus={(e) => e.currentTarget.select()}
        aria-label={t("columns.link")}
        className={state === "failed" ? "h-8 min-w-0 flex-1 rounded-lg border border-input bg-transparent px-2 text-xs" : "sr-only"}
      />
      <Tooltip>
        <TooltipTrigger asChild>
          <Button type="button" variant="outline" size="icon-sm" onClick={copy} aria-label={label}>
            {state === "copied" ? <Check aria-hidden /> : <Copy aria-hidden />}
          </Button>
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
      {state === "failed" && (
        <span role="alert" className="text-xs text-destructive">
          {t("copyFailed")}
        </span>
      )}
    </div>
  );
}
