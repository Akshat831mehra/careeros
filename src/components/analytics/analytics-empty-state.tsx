import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export function AnalyticsEmptyState({
  icon: Icon,
  title,
  description,
  className,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-surface-muted/60 px-4 py-10 text-center",
        className,
      )}
    >
      <span className="flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-surface text-muted">
        <Icon className="h-4 w-4" strokeWidth={1.8} />
      </span>
      <p className="text-[12px] font-medium text-foreground">{title}</p>
      <p className="max-w-[280px] text-[11px] leading-relaxed text-muted">{description}</p>
    </div>
  );
}
