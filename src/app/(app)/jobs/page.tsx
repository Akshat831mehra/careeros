import type { Metadata } from "next";
import type { JobCaptureKind, JobCaptureStatus, JobSource } from "@prisma/client";
import { CheckCircle2, Crosshair, ExternalLink, Radar, Sparkles } from "lucide-react";
import { getAppOrigin } from "@/lib/app-origin";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { ensureIntegrationToken } from "@/lib/job-radar";
import { scoreJobMatch, type JobMatchResult } from "@/lib/job-match";
import { PageHeader } from "@/components/modules/page-header";
import { StatCard } from "@/components/dashboard/stat-card";
import { JobsWorkspace, type CaptureRow, type SavedSearchRow } from "@/components/jobs/jobs-workspace";

// This route reads the user session on every request; allow it to block navigation.
export const instant = false;

export const metadata: Metadata = { title: "Job Radar" };

function sevenDaysAgoIso() {
  return new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
}

export default async function JobsPage() {
  const user = await requireUser();
  const baseUrl = await getAppOrigin();

  const [token, savedSearches, captures, profile] = await Promise.all([
    ensureIntegrationToken(user.id),
    prisma.savedSearch.findMany({
      where: { userId: user.id },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 100,
    }),
    prisma.jobCapture.findMany({
      where: { userId: user.id },
      include: { application: { select: { id: true, status: true } } },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
    prisma.candidateProfile.findUnique({
      where: { userId: user.id },
      select: {
        skills: true,
        preferredRoles: true,
        preferredLocations: true,
        headline: true,
        currentDesignation: true,
        totalExperience: true,
        workMode: true,
      },
    }),
  ]);

  const searchRows: SavedSearchRow[] = savedSearches.map((search) => ({
    id: search.id,
    name: search.name,
    query: search.query,
    location: search.location,
    locations: search.locations,
    experienceMin: search.experienceMin,
    experienceMax: search.experienceMax,
    postedWithinHours: search.postedWithinHours,
    sources: search.sources as JobSource[],
    createdAt: search.createdAt.toISOString(),
  }));

  const captureRows: CaptureRow[] = captures.map((capture) => ({
    id: capture.id,
    source: capture.source as JobSource,
    kind: capture.kind as JobCaptureKind,
    status: capture.status as JobCaptureStatus,
    url: capture.url,
    title: capture.title,
    companyName: capture.companyName,
    location: capture.location,
    postedAt: capture.postedAt?.toISOString() ?? null,
    openedAt: capture.openedAt?.toISOString() ?? null,
    lastOpenedAt: capture.lastOpenedAt?.toISOString() ?? null,
    openCount: capture.openCount,
    searchQuery: capture.searchQuery,
    createdAt: capture.createdAt.toISOString(),
    applicationId: capture.applicationId,
  }));

  const matchReady = Boolean(
    profile?.skills.length ||
      profile?.preferredRoles.length ||
      profile?.preferredLocations.length ||
      profile?.headline ||
      profile?.currentDesignation ||
      profile?.totalExperience ||
      profile?.workMode,
  );
  const matches: Record<string, JobMatchResult> = {};
  if (profile) {
    for (const capture of captures) {
      matches[capture.id] = scoreJobMatch(profile, {
        title: capture.title,
        companyName: capture.companyName,
        description: capture.description,
        location: capture.location,
        employmentType: capture.employmentType,
      });
    }
  }

  const appliedCount = captureRows.filter((capture) => capture.kind === "APPLIED").length;
  const openedCount = captureRows.filter((capture) => capture.openCount > 0).length;
  const recentCutoff = sevenDaysAgoIso();
  const recentCount = captureRows.filter((capture) => capture.createdAt >= recentCutoff).length;

  return (
    <div className="animate-fade-in">
      <PageHeader
        eyebrow="Discovery"
        title="Job Radar"
        description="Launch saved searches across portals, capture jobs from your logged-in browser, and track opens without marking anything applied."
      />

      <section className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard label="Saved searches" value={searchRows.length} sub="Ready to run" icon={Radar} tone="brand" />
        <StatCard label="Captured jobs" value={captureRows.length} sub="From all portals" icon={Crosshair} tone="blue" />
        <StatCard label="Opened jobs" value={openedCount} sub="Launched from CareerOS" icon={ExternalLink} tone="blue" />
        <StatCard label="Applied captured" value={appliedCount} sub="Auto-tracked" icon={CheckCircle2} tone="green" />
        <StatCard label="This week" value={recentCount} sub="New captures" icon={Sparkles} tone="amber" />
      </section>

      <JobsWorkspace
        token={token}
        baseUrl={baseUrl}
        savedSearches={searchRows}
        captures={captureRows}
        matches={matches}
        matchReady={matchReady}
      />
    </div>
  );
}
