"use client";

import { useState } from "react";
import { BarChart3, LineChart, Minus, TrendingDown, TrendingUp } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { AnalyticsEmptyState } from "@/components/analytics/analytics-empty-state";
import type { AnalyticsData } from "@/lib/analytics";
import { cn } from "@/lib/utils";

export function WeeklyTrend({ data }: { data: AnalyticsData["weekly"] }) {
  const [mode, setMode] = useState<"bar" | "line">("bar");
  const max = Math.max(...data.points.map((point) => point.count), 1);
  const chartPoints = data.points.map((point, index) => ({
    ...point,
    x: index * (640 / 7),
    y: 140 - (point.count / max) * 116,
  }));
  const linePoints = chartPoints.map((point) => `${point.x},${point.y}`).join(" ");
  const areaPath = `M 0 140 L ${linePoints} L 640 140 Z`;
  const hasData = data.total > 0;

  return (
    <Card className="h-full">
      <CardHeader>
        <div>
          <CardTitle>Application momentum</CardTitle>
          <p className="mt-1 text-[11px] text-muted">Applications submitted over the last 8 weeks</p>
        </div>
        <div className="flex items-center gap-1 rounded-lg border border-border bg-surface-muted p-0.5">
          <Button
            type="button"
            size="xs"
            variant={mode === "bar" ? "secondary" : "ghost"}
            className="h-6 px-2"
            onClick={() => setMode("bar")}
            aria-label="Show weekly trend as bars"
            aria-pressed={mode === "bar"}
          >
            <BarChart3 className="h-3 w-3" />
          </Button>
          <Button
            type="button"
            size="xs"
            variant={mode === "line" ? "secondary" : "ghost"}
            className="h-6 px-2"
            onClick={() => setMode("line")}
            aria-label="Show weekly trend as a line"
            aria-pressed={mode === "line"}
          >
            <LineChart className="h-3 w-3" />
          </Button>
        </div>
      </CardHeader>

      <CardContent className="pt-5">
        <div className="flex items-end justify-between gap-3">
          <div>
            <p className="text-[26px] font-semibold leading-none tracking-[-0.045em] text-foreground tabular-nums">
              {data.total}
            </p>
            <p className="mt-1 text-[10.5px] text-muted">{data.average} applications per week</p>
          </div>
          <Badge
            variant={data.growth > 0 ? "success" : data.growth < 0 ? "danger" : "default"}
            className="gap-1"
          >
            {data.growth > 0 ? (
              <TrendingUp className="h-3 w-3" />
            ) : data.growth < 0 ? (
              <TrendingDown className="h-3 w-3" />
            ) : (
              <Minus className="h-3 w-3" />
            )}
            {data.growth > 0 ? "+" : ""}
            {data.growth}% vs prior
          </Badge>
        </div>

        {!hasData ? (
          <AnalyticsEmptyState
            className="mt-4"
            icon={BarChart3}
            title="No applications in this window"
            description="Set a date applied on an application to start tracking your weekly submission momentum."
          />
        ) : (
          <div className="relative mt-5">
            <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[130px]">
              {[0, 1, 2, 3].map((line) => (
                <div
                  key={line}
                  className="absolute left-0 right-0 border-t border-border/70"
                  style={{ top: `${line * 43.3}px` }}
                />
              ))}
            </div>

            {mode === "bar" ? (
              <div
                className="relative flex h-[130px] items-end gap-1.5 sm:gap-2.5"
                role="img"
                aria-label={`Weekly applications: ${data.points.map((point) => point.count).join(", ")}`}
              >
                {data.points.map((point, index) => {
                  const height = point.count === 0 ? 3 : Math.max(8, (point.count / max) * 130);
                  return (
                    <div key={point.weekStart} className="group flex h-full flex-1 items-end justify-center">
                      <div
                        className={cn(
                          "w-full max-w-9 rounded-t-md transition-all duration-300",
                          index === data.points.length - 1
                            ? "bg-brand"
                            : "bg-brand/25 group-hover:bg-brand/45",
                        )}
                        style={{ height: `${height}px` }}
                        title={`${point.label}: ${point.count} ${point.count === 1 ? "application" : "applications"}`}
                      />
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="relative h-[130px]">
                <svg
                  viewBox="0 0 640 160"
                  preserveAspectRatio="none"
                  className="h-[130px] w-full overflow-visible"
                  role="img"
                  aria-label={`Weekly applications: ${data.points.map((point) => point.count).join(", ")}`}
                >
                  <defs>
                    <linearGradient id="analytics-trend-fill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="var(--brand)" stopOpacity={0.26} />
                      <stop offset="100%" stopColor="var(--brand)" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <path d={areaPath} fill="url(#analytics-trend-fill)" />
                  <polyline
                    points={linePoints}
                    fill="none"
                    stroke="var(--brand)"
                    strokeWidth={2.5}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    vectorEffect="non-scaling-stroke"
                  />
                </svg>
                {chartPoints.map((point) => (
                  <span
                    key={point.weekStart}
                    className="absolute h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-brand bg-surface"
                    style={{
                      left: `${(point.x / 640) * 100}%`,
                      top: `${(point.y / 160) * 100}%`,
                    }}
                    title={`${point.label}: ${point.count} ${point.count === 1 ? "application" : "applications"}`}
                  />
                ))}
              </div>
            )}

            <div className="mt-2 grid grid-cols-8 gap-1.5 sm:gap-2.5">
              {data.points.map((point, index) => (
                <span
                  key={point.weekStart}
                  className={cn(
                    "truncate text-center text-[9px] tabular-nums",
                    index === data.points.length - 1 ? "font-medium text-foreground-soft" : "text-muted",
                  )}
                  title={`Week of ${point.weekStart.slice(0, 10)}`}
                >
                  {point.label}
                </span>
              ))}
            </div>
          </div>
        )}

        <p className="mt-4 border-t border-border pt-3 text-[10px] text-muted">
          {data.previousTotal} applications in the previous 8 weeks
        </p>
      </CardContent>
    </Card>
  );
}
