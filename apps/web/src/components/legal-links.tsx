import Link from "next/link";
import { cn } from "@/lib/utils";

const PAGES = [
  ["/terms", "terms"],
  ["/privacy", "privacy"],
  ["/legal", "operator"],
] as const;

export function LegalLinks({
  labels,
  className,
}: {
  labels: { nav: string; terms: string; privacy: string; operator: string };
  className?: string;
}) {
  return (
    <nav aria-label={labels.nav} className={cn("flex flex-wrap justify-center gap-x-4", className)}>
      {PAGES.map(([href, key]) => (
        <Link
          key={href}
          href={href}
          className="rounded-sm py-2 text-xs text-muted-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {labels[key]}
        </Link>
      ))}
    </nav>
  );
}
