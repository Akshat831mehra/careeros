"use client";

import { useState } from "react";
import { ArrowUpRight, Table2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { AnalyticsEmptyState } from "@/components/analytics/analytics-empty-state";
import type { AnalyticsData, SourceRow } from "@/lib/analytics";
import { cn } from "@/lib/utils";

type Filter = "ALL" | SourceRow["kind"];

const filters: Array<{ key: Filter; label: string }> = [
  { key: "ALL", label: "All" },
  { key: "REFERRAL", label: "Referrals" },
  { key: "JOB_SOURCE", label: "Job boards" },
];

export function SourceEffectiveness({ data }: { data: AnalyticsData["sources"] }) {
  const [filter, setFilter] = useState<Filter>("ALL");
  const rows = filter === "ALL" ? data.combined : data.combined.filter((row) => row.kind === filter);
  const best = data.combined.reduce<SourceRow | null>(
    (top, row) => (!top || row.responseRate > top.responseRate ? row : top),
    null,
  );

  return (
    <Card className="h-full">
      <CardHeader>
        <div>
          <CardTitle>Source effectiveness</CardTitle>
          <p className="mt-1 text-[11px] text-muted">
            {best && best.responseRate > 0
              ? `${best.label} has the strongest response rate at ${best.responseRate}%`
              : "Where your opportunities and replies come from"}
          </p>
        </div>
        <Badge variant="brand">{data.combined.length} sources</Badge>
      </CardHeader>

      <CardContent className="pt-5">
        <div className="mb-4 flex flex-wrap items-center gap-1.5">
          {filters.map((item) => (
            <Button
              key={item.key}
              type="button"
              size="xs"
              variant={filter === item.key ? "secondary" : "ghost"}
              className="h-7"
              onClick={() => setFilter(item.key)}
              aria-pressed={filter === item.key}
            >
              {item.label}
            </Button>
          ))}
        </div>

        {rows.length === 0 ? (
          <AnalyticsEmptyState
            icon={Table2}
            title="No source data yet"
            description="Set a referral source on an application or connect a job capture to compare channels."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[540px] border-collapse text-left">
              <thead>
                <tr className="border-b border-border text-[9.5px] uppercase tracking-[0.08em] text-muted">
                  <th className="pb-2 pr-3 font-medium">Source</th>
                  <th className="pb-2 px-2 text-right font-medium">Applied</th>
                  <th className="pb-2 px-2 text-right font-medium">Replies</th>
                  <th className="pb-2 px-2 text-right font-medium">Interviews</th>
                  <th className="pb-2 px-2 text-right font-medium">Offers</th>
                  <th className="pb-2 pl-3 font-medium">Reply rate</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.key} className="border-b border-border/60 last:border-0">
                    <td className="py-2.5 pr-3">
                      <div className="flex items-center gap-2">
                        <span className="max-w-[150px] truncate text-[11.5px] font-medium text-foreground-soft">
                          {row.label}
                        </span>
                        <Badge
                          variant={row.kind === "JOB_SOURCE" ? "info" : "brand"}
                          className="hidden sm:inline-flex"
                        >
                          {row.kind === "JOB_SOURCE" ? "Board" : "Referral"}
                        </Badge>
                      </div>
                    </td>
                    <td className="px-2 py-2.5 text-right text-[11.5px] tabular-nums text-foreground-soft">
                      {row.total}
                    </td>
                    <td className="px-2 py-2.5 text-right text-[11.5px] tabular-nums text-muted-strong">
                      {row.responses}
                    </td>
                    <td className="px-2 py-2.5 text-right text-[11.5px] tabular-nums text-muted-strong">
                      {row.interviews}
                    </td>
                    <td className="px-2 py-2.5 text-right text-[11.5px] tabular-nums text-muted-strong">
                      {row.offers}
                    </td>
                    <td className="py-2.5 pl-3">
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 w-16 overflow-hidden rounded-full bg-surface-hover sm:w-20">
                          <div
                            className={cn(
                              "h-full rounded-full",
                              row.responseRate >= 50 ? "bg-success" : "bg-brand",
                            )}
                            style={{ width: `${Math.min(100, row.responseRate)}%` }}
                          />
                        </div>
                        <span className="w-8 text-right text-[10.5px] font-medium tabular-nums text-foreground-soft">
                          {row.responseRate}%
                        </span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <p className="mt-4 flex items-center gap-1.5 border-t border-border pt-3 text-[10px] text-muted">
          <ArrowUpRight className="h-3 w-3 shrink-0" />
          Board data comes from linked job captures; referrals come from application sources.
        </p>
      </CardContent>
    </Card>
  );
}
