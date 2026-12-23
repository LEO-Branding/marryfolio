import { cn } from "@/lib/utils";

// AGPL section 13: people who use the app over a network are offered its source. An edition without a source URL
// renders nothing.
export function SourceLink({ url, label, className }: { url: string | null; label: string; className?: string }) {
  if (!url) return null;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(
        "rounded-sm text-xs text-muted-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50",
        className,
      )}
    >
      {label}
    </a>
  );
}
