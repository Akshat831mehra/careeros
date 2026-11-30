import { Activity, Flame } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { AnalyticsEmptyState } from "@/components/analytics/analytics-empty-state";
import type { AnalyticsData } from "@/lib/analytics";
import { cn } from "@/lib/utils";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function shortDate(iso: string) {
  return `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}`;
}

function intensity(count: number) {
  if (count === 0) return "bg-surface-hover";
  if (count <= 2) return "bg-brand/35";
  return "bg-brand";
}

export function ActivityStreak({ data }: { data: AnalyticsData["activity"] }) {
  return (
    <Card className="h-full">
      <CardHeader>
        <div>
          <CardTitle>Activity streak</CardTitle>
          <p className="mt-1 text-[11px] text-muted">Your last 28 days of logged actions</p>
        </div>
        <Badge variant="brand" className="gap-1">
          <Flame className="h-3 w-3" />
          {data.currentStreak}d streak
        </Badge>
      </CardHeader>

      <CardContent className="pt-5">
        {data.total === 0 ? (
          <AnalyticsEmptyState
            icon={Activity}
            title="No activity logged yet"
            description="Every action you take in CareerOS is logged here to build your consistency streak."
          />
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
              <div>
                <p className="text-[28px] font-semibold leading-none tracking-[-0.05em] text-foreground tabular-nums">
                  {data.currentStreak}
                </p>
                <p className="mt-1 text-[10px] text-muted">day current streak</p>
              </div>
              <div className="flex gap-6 border-l border-border pl-6">
                <div>
                  <p className="text-[15px] font-semibold text-foreground-soft tabular-nums">
                    {data.longestStreak}
                  </p>
                  <p className="text-[9.5px] text-muted">best streak</p>
                </div>
                <div>
                  <p className="text-[15px] font-semibold text-foreground-soft tabular-nums">
                    {data.thisWeek}
                  </p>
                  <p className="text-[9.5px] text-muted">this week</p>
                </div>
                <div>
                  <p className="text-[15px] font-semibold text-foreground-soft tabular-nums">
                    {data.total}
                  </p>
                  <p className="text-[9.5px] text-muted">all time</p>
                </div>
              </div>
            </div>

            <div className="mt-6 grid grid-cols-[repeat(14,minmax(0,1fr))] gap-1 sm:gap-1.5">
              {data.daily.map((day) => (
                <span
                  key={day.date}
                  className={cn(
                    "aspect-square w-full rounded-[3px] transition-colors",
                    intensity(day.count),
                  )}
                  title={`${shortDate(day.date)}: ${day.count} ${day.count === 1 ? "action" : "actions"}`}
                />
              ))}
            </div>
            <div className="mt-2 flex items-center justify-between text-[9px] text-muted">
              <span>{shortDate(data.daily[0].date)}</span>
              <span>Today</span>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
