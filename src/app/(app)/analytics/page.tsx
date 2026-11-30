import type { Metadata } from "next";
import { CalendarDays } from "lucide-react";
import { AnalyticsDashboard } from "@/components/analytics/analytics-dashboard";
import { PageHeader } from "@/components/modules/page-header";
import { Badge } from "@/components/ui/badge";
import { getAnalytics } from "@/lib/analytics";
import { requireUser } from "@/lib/session";

// This route reads the user session on every request; allow it to block navigation.
export const instant = false;

export const metadata: Metadata = {
  title: "Analytics",
};

export default async function AnalyticsPage() {
  const user = await requireUser();
  const data = await getAnalytics(user.id);

  return (
    <div className="animate-fade-in">
      <PageHeader
        eyebrow="Insights"
        title="Analytics"
        description="Track your pipeline, submission momentum, response speed and outreach performance in one place."
      >
        <Badge variant="brand" className="gap-1.5 px-2 py-1">
          <CalendarDays className="h-3 w-3" />
          Last 8 weeks
        </Badge>
      </PageHeader>

      <div className="mt-6">
        <AnalyticsDashboard data={data} />
      </div>
    </div>
  );
}
