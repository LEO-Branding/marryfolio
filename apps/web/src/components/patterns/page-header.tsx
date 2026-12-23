import type { ReactNode } from "react";

// A <div>, not <header>: the shell owns the single top-level <header>.
export function PageHeader({
  title,
  description,
  count,
  primary,
  secondary,
  overflow,
}: {
  title: string;
  description?: ReactNode;
  count?: number;
  primary?: ReactNode;
  secondary?: ReactNode;
  overflow?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0">
        <div className="flex items-baseline gap-2">
          <h1 className="font-display text-2xl font-semibold text-foreground">{title}</h1>
          {count !== undefined && <span className="text-sm text-muted-foreground">{count}</span>}
        </div>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      {(primary || secondary || overflow) && (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {secondary}
          {primary}
          {overflow}
        </div>
      )}
    </div>
  );
}
