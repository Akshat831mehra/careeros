import { AlertCircle, MailCheck, Send, Timer } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { AnalyticsEmptyState } from "@/components/analytics/analytics-empty-state";
import type { AnalyticsData } from "@/lib/analytics";
import { cn } from "@/lib/utils";

function MiniStat({ label, value, icon: Icon, tone }: {
  label: string;
  value: string | number;
  icon: typeof Send;
  tone: string;
}) {
  return (
    <div className="rounded-lg border border-border bg-surface-muted/60 p-2.5">
      <div className="flex items-center gap-1.5 text-[9.5px] uppercase tracking-[0.06em] text-muted">
        <Icon className={cn("h-3 w-3", tone)} />
        {label}
      </div>
      <p className="mt-1.5 text-[17px] font-semibold leading-none tracking-[-0.03em] text-foreground tabular-nums">
        {value}
      </p>
    </div>
  );
}

export function OutreachHealth({ data }: { data: AnalyticsData["outreach"] }) {
  return (
    <Card className="h-full">
      <CardHeader>
        <div>
          <CardTitle>Outreach health</CardTitle>
          <p className="mt-1 text-[11px] text-muted">Replies and follow-ups by channel</p>
        </div>
        {data.followUpsDue > 0 && (
          <Badge variant="warning" className="gap-1">
            <Timer className="h-3 w-3" />
            {data.followUpsDue} due
          </Badge>
        )}
      </CardHeader>

      <CardContent className="pt-5">
        {data.total === 0 ? (
          <AnalyticsEmptyState
            icon={Send}
            title="No outreach tracked"
            description="Log a message to see reply rates, channel performance and upcoming follow-ups."
          />
        ) : (
          <>
            <div className="grid grid-cols-3 gap-2">
              <MiniStat label="Sent" value={data.sent} icon={Send} tone="text-brand" />
              <MiniStat label="Replies" value={data.replied} icon={MailCheck} tone="text-success" />
              <MiniStat label="Reply rate" value={`${data.replyRate}%`} icon={Timer} tone="text-info" />
            </div>

            {data.followUpsDue > 0 && (
              <div className="mt-3 flex items-center gap-2 rounded-lg border border-warning/15 bg-warning-soft px-3 py-2 text-[10.5px] text-warning">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                {data.followUpsDue} {data.followUpsDue === 1 ? "follow-up is" : "follow-ups are"} due now
              </div>
            )}

            <div className="mt-5 space-y-3.5">
              {data.byChannel.filter((channel) => channel.total > 0).map((channel) => (
                <div key={channel.channel}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[11px] text-foreground-soft">{channel.label}</span>
                    <span className="shrink-0 text-[10px] tabular-nums text-muted">
                      {channel.replied}/{channel.sent} replied
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-surface-hover">
                    <div
                      className={cn(
                        "h-full rounded-full",
                        channel.replyRate >= 40 ? "bg-success" : "bg-brand",
                      )}
                      style={{ width: `${Math.min(100, channel.replyRate)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
