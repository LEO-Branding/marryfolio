import type { ComponentProps } from "react";
import { Badge } from "@/components/ui/badge";

// The title attribute alone is invisible to screen readers and touch users, so the label is also sr-only text.
export function LabeledBadge({ label, children, ...props }: { label: string } & Omit<ComponentProps<typeof Badge>, "title">) {
  return (
    <Badge title={label} {...props}>
      <span className="sr-only">{label}: </span>
      {children}
    </Badge>
  );
}
