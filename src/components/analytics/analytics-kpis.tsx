import {
  BriefcaseBusiness,
  CalendarCheck2,
  Flame,
  MessageSquareReply,
  Send,
  Trophy,
  type LucideIcon,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import type { AnalyticsData } from "@/lib/analytics";
import { cn } from "@/lib/utils";

const tones = {
  brand: "bg-brand-soft text-brand",
  blue: "bg-info-soft text-info",
  amber: "bg-warning-soft text-warning",
  green: "bg-success-soft text-success",
  neutral: "bg-surface-hover text-muted-strong",
} as const;

function KpiCard({
  label,
  value,
  sub,
  icon: Icon,
  tone,
}: {
  label: string;
  value: string | number;
  sub: string;
  icon: LucideIcon;
  tone: keyof typeof tones;
}) {
  return (
    <Card className="group relative overflow-hidden p-3.5 transition-colors hover:border-border-strong/70">
      <div className="flex items-start justify-between gap-2">
        <p className="text-[9.5px] font-medium uppercase tracking-[0.08em] text-muted">{label}</p>
        <span className={cn("flex h-6 w-6 items-center justify-center rounded-md", tones[tone])}>
          <Icon className="h-3 w-3" strokeWidth={2} />
        </span>
      </div>
      <p className="mt-2.5 text-[23px] font-semibold leading-none tracking-[-0.045em] text-foreground tabular-nums">
        {value}
      </p>
      <p className="mt-1.5 truncate text-[10px] leading-tight text-muted">{sub}</p>
    </Card>
  );
}

export function AnalyticsKpis({ data }: { data: AnalyticsData }) {
  const interviewStage = data.funnel.stages.find((stage) => stage.key === "interviews");

  return (
    <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
      <KpiCard
        label="Applications"
        value={data.summary.applications}
        sub={`${data.funnel.closed} closed`}
        icon={BriefcaseBusiness}
        tone="brand"
      />
      <KpiCard
        label="Submitted"
        value={data.summary.applied}
        sub={`${data.weekly.total} in last 8 weeks`}
        icon={Send}
        tone="blue"
      />
      <KpiCard
        label="Interviews"
        value={data.summary.interviewsReached}
        sub={`${interviewStage?.conversion ?? 0}% from applied`}
        icon={CalendarCheck2}
        tone="amber"
      />
      <KpiCard
        label="Offers"
        value={data.summary.offers}
        sub={`${data.funnel.conversionToOffer}% applied → offer`}
        icon={Trophy}
        tone="green"
      />
      <KpiCard
        label="Outreach replies"
        value={`${data.summary.outreachReplyRate}%`}
        sub={`${data.outreach.replied} of ${data.outreach.sent} sent`}
        icon={MessageSquareReply}
        tone="blue"
      />
      <KpiCard
        label="Current streak"
        value={`${data.summary.currentStreak}d`}
        sub={`${data.activity.today} actions today`}
        icon={Flame}
        tone="amber"
      />
    </section>
  );
}
