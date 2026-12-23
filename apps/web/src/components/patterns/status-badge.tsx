import { AlertCircle, CheckCircle2, Clock, Info, MinusCircle, type LucideIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { toneForRuntime, type StatusKind, type StatusOf, type Tone } from "@/lib/ui-logic";

// Icon plus text so the status never relies on colour alone.
const TONE_UI: Record<Tone, { variant: "success" | "warning" | "destructive" | "info" | "secondary"; icon: LucideIcon }> = {
  success: { variant: "success", icon: CheckCircle2 },
  warning: { variant: "warning", icon: Clock },
  destructive: { variant: "destructive", icon: AlertCircle },
  info: { variant: "info", icon: Info },
  muted: { variant: "secondary", icon: MinusCircle },
};

type StatusBadgeProps = {
  [K in StatusKind]: { kind: K; status: StatusOf<K>; label: string };
}[StatusKind];

export function StatusBadge({ kind, status, label }: StatusBadgeProps) {
  const { variant, icon: Icon } = TONE_UI[toneForRuntime(kind, status)];
  return (
    <Badge variant={variant}>
      <Icon aria-hidden />
      {label}
    </Badge>
  );
}
