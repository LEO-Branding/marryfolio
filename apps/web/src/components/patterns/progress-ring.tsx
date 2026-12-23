import type { CSSProperties } from "react";
import { ringGeometry, ringPercent } from "@/lib/ui-logic";

const STROKE = 6;

export function ProgressRing({ value, label, size = 64 }: { value: number; label: string; size?: number }) {
  const radius = (size - STROKE) / 2;
  const { circumference, dashOffset } = ringGeometry(value, radius);
  const center = size / 2;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${label} ${ringPercent(value)}%`} className="shrink-0 -rotate-90">
      <circle cx={center} cy={center} r={radius} fill="none" strokeWidth={STROKE} className="stroke-muted" />
      <circle
        cx={center}
        cy={center}
        r={radius}
        fill="none"
        strokeWidth={STROKE}
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={dashOffset}
        className="stroke-accent-decor motion-safe:animate-ring-draw"
        style={{ "--ring-circumference": circumference } as CSSProperties}
      />
    </svg>
  );
}
