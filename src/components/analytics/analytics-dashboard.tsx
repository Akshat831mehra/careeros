"use client";

import { ActivityStreak } from "@/components/analytics/activity-streak";
import { AnalyticsKpis } from "@/components/analytics/analytics-kpis";
import { OutreachHealth } from "@/components/analytics/outreach-health";
import { PipelineFunnel } from "@/components/analytics/pipeline-funnel";
import { ResponseSpeed } from "@/components/analytics/response-speed";
import { SourceEffectiveness } from "@/components/analytics/source-effectiveness";
import { WeeklyTrend } from "@/components/analytics/weekly-trend";
import type { AnalyticsData } from "@/lib/analytics";

export function AnalyticsDashboard({ data }: { data: AnalyticsData }) {
  return (
    <div className="animate-fade-in">
      <AnalyticsKpis data={data} />

      <section className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-12">
        <div className="xl:col-span-6">
          <PipelineFunnel data={data.funnel} />
        </div>
        <div className="xl:col-span-6">
          <WeeklyTrend data={data.weekly} />
        </div>
        <div className="xl:col-span-8">
          <SourceEffectiveness data={data.sources} />
        </div>
        <div className="xl:col-span-4">
          <OutreachHealth data={data.outreach} />
        </div>
        <div className="xl:col-span-5">
          <ResponseSpeed data={data.responseSpeed} />
        </div>
        <div className="xl:col-span-7">
          <ActivityStreak data={data.activity} />
        </div>
      </section>

      <footer className="mt-8 flex flex-col items-center justify-between gap-2 border-t border-border pt-5 text-[10px] text-muted sm:flex-row">
        <p>Insights are calculated from your private CareerOS workspace.</p>
        <p className="flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full bg-success" />
          Updated {data.generatedAt.slice(0, 10)}
        </p>
      </footer>
    </div>
  );
}
