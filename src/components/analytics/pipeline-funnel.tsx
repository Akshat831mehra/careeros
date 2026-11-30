import { Filter } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { AnalyticsEmptyState } from "@/components/analytics/analytics-empty-state";
import type { AnalyticsData, FunnelStage } from "@/lib/analytics";
import { cn } from "@/lib/utils";

const barTones: Record<FunnelStage["tone"], string> = {
  neutral: "bg-border-strong",
  info: "bg-info",
  brand: "bg-brand",
  warning: "bg-warning",
  success: "bg-success",
};

const dotTones: Record<FunnelStage["tone"], string> = {
  neutral: "bg-muted",
  info: "bg-info",
  brand: "bg-brand",
  warning: "bg-warning",
  success: "bg-success",
};

export function PipelineFunnel({ data }: { data: AnalyticsData["funnel"] }) {
  const hasData = data.total > 0;

  return (
    <Card className="h-full">
      <CardHeader>
        <div>
          <CardTitle>Pipeline funnel</CardTitle>
          <p className="mt-1 text-[11px] text-muted">
            {data.appliedBase} {data.appliedBase === 1 ? "application" : "applications"} entered the funnel at Applied
          </p>
        </div>
        <Badge variant="success">{data.conversionToOffer}% to offer</Badge>
      </CardHeader>

      <CardContent className="pt-5">
        {!hasData ? (
          <AnalyticsEmptyState
            icon={Filter}
            title="No pipeline yet"
            description="Add an application and move it through your pipeline to see stage-by-stage conversion."
          />
        ) : (
          <div className="space-y-4">
            {data.stages.map((stage, index) => {
              const denominator = stage.key === "to-apply" ? data.total : data.appliedBase;
              const width = denominator ? Math.min(100, (stage.reached / denominator) * 100) : 0;
              return (
                <div key={stage.key}>
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", dotTones[stage.tone])} />
                      <span className="truncate text-[11.5px] font-medium text-foreground-soft">
                        {stage.label}
                      </span>
                      <span className="text-[10px] text-muted">
                        {index === 0 ? "of all" : "reached"}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-baseline gap-2 tabular-nums">
                      <span className="text-[12px] font-semibold text-foreground">{stage.count}</span>
                      <span className="text-[10px] text-muted">{stage.reached} reached</span>
                      <span className="w-8 text-right text-[10px] font-medium text-muted-strong">
                        {stage.conversion}%
                      </span>
                    </div>
                  </div>
                  <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-surface-hover">
                    <div
                      className={cn(
                        "h-full rounded-full transition-[width] duration-500 ease-out",
                        barTones[stage.tone],
                      )}
                      style={{ width: `${width}%` }}
                      title={`${stage.label}: ${stage.count} now, ${stage.reached} reached (${stage.conversion}%)`}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
