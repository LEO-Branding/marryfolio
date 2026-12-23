import { Card } from "@/components/ui/card";
import { ProgressRing } from "./progress-ring";

// e2e reads the value as the <p> right after the label <p>; keep them adjacent siblings.
export function StatCard({ label, value, sub, progress }: { label: string; value: string | number; sub?: string; progress?: number }) {
  return (
    <Card className="flex-row items-center justify-between gap-3 p-4">
      <div className="min-w-0">
        <p className="text-sm text-muted-foreground">{label}</p>
        <p className="font-display text-2xl font-semibold text-foreground">{value}</p>
        {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
      </div>
      {progress !== undefined && <ProgressRing value={progress} label={label} />}
    </Card>
  );
}
