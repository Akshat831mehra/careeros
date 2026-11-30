import { Gauge, Info } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { AnalyticsEmptyState } from "@/components/analytics/analytics-empty-state";
import type { AnalyticsData } from "@/lib/analytics";
import { cn } from "@/lib/utils";

export function ResponseSpeed({ data }: { data: AnalyticsData["responseSpeed"] }) {
  const hasData = data.sampleSize > 0 && data.averageDays !== null;
  const pace =
    data.averageDays === null
      ? null
      : data.averageDays <= 7
        ? { label: "Fast", variant: "success" as const, className: "text-success" }
        : data.averageDays <= 14
          ? { label: "Steady", variant: "warning" as const, className: "text-warning" }
          : { label: "Slow", variant: "danger" as const, className: "text-danger" };
  const markerPosition = Math.min(95, Math.max(5, ((data.averageDays ?? 0) / 30) * 100));

  return (
    <Card className="h-full">
      <CardHeader>
        <div>
          <CardTitle>Response speed</CardTitle>
          <p className="mt-1 text-[11px] text-muted">From submission to first interview or status change</p>
        </div>
        {pace && (
          <Badge variant={pace.variant} className="gap-1">
            <span className={cn("h-1.5 w-1.5 rounded-full bg-current")} />
            {pace.label}
          </Badge>
        )}
      </CardHeader>

      <CardContent className="pt-5">
        {!hasData ? (
          <AnalyticsEmptyState
            icon={Gauge}
            title="Not enough response data"
            description="Add a date applied plus an interview or status change to measure your response time."
          />
        ) : (
          <>
            <div className="flex items-end gap-5">
              <div>
                <div className="flex items-baseline gap-1.5">
                  <p className="text-[38px] font-semibold leading-none tracking-[-0.05em] text-foreground tabular-nums">
                    {data.averageDays}
                  </p>
                  <span className="text-[12px] font-medium text-muted">days</span>
                </div>
                <p className="mt-1 text-[10.5px] text-muted">average to first response</p>
              </div>
              <div className="mb-0.5 flex gap-4 border-l border-border pl-5">
                <div>
                  <p className="text-[15px] font-semibold text-foreground-soft tabular-nums">
                    {data.medianDays}
                  </p>
                  <p className="text-[9.5px] text-muted">median</p>
                </div>
                <div>
                  <p className="text-[15px] font-semibold text-foreground-soft tabular-nums">
                    {data.sampleSize}
                  </p>
                  <p className="text-[9.5px] text-muted">samples</p>
                </div>
              </div>
            </div>

            <div className="mt-6">
              <div className="relative h-2 w-full rounded-full bg-gradient-to-r from-success via-brand to-warning">
                <span
                  className="absolute -top-1 h-4 w-1.5 -translate-x-1/2 rounded-full border border-border-strong bg-surface shadow-sm"
                  style={{ left: `${markerPosition}%` }}
                  aria-hidden
                />
              </div>
              <div className="mt-1.5 flex justify-between text-[9px] text-muted">
                <span>0 days</span>
                <span>30+ days</span>
              </div>
            </div>

            <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border pt-3 text-[10px] text-muted">
              <span>Fastest {data.fastestDays}d</span>
              <span>Slowest {data.slowestDays}d</span>
              <span>{data.interviewSamples} interviews</span>
              <span>{data.activitySamples} status changes</span>
            </div>

            <p className="mt-2 flex items-start gap-1.5 text-[9.5px] leading-relaxed text-muted">
              <Info className="mt-px h-3 w-3 shrink-0" />
              Interview dates take priority over status-change logs when both exist.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
