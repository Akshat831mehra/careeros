"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import type { JobSource } from "@prisma/client";
import { AlertCircle, ArrowLeft, CheckCircle2, ExternalLink, Loader2, Radar, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { JOB_SOURCE_OPTIONS } from "@/lib/constants";
import { postJson } from "@/lib/client-api";

type IngestResult = {
  created: number;
  updated: number;
  companiesCreated: number;
  applicationsCreated: number;
  applicationsUpdated: number;
};

type ShareCaptureFormProps = {
  initialUrl: string;
  initialTitle: string;
  initialCompany: string;
  initialSource: JobSource;
  sharedText: string;
};

export function ShareCaptureForm({
  initialUrl,
  initialTitle,
  initialCompany,
  initialSource,
  sharedText,
}: ShareCaptureFormProps) {
  const [url, setUrl] = useState(initialUrl);
  const [title, setTitle] = useState(initialTitle);
  const [company, setCompany] = useState(initialCompany);
  const [source, setSource] = useState<JobSource>(initialSource);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<IngestResult | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSaving(true);
    try {
      const saved = await postJson<IngestResult>("/api/jobs/ingest", {
        source,
        kind: "APPLIED",
        jobs: [
          {
            url,
            title,
            company,
            appliedAt: new Date().toISOString(),
            ...(sharedText ? { description: sharedText.slice(0, 50_000) } : {}),
          },
        ],
      });
      setResult(saved);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save this job. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  if (result) {
    return (
      <Card className="border-success/20 bg-success-soft/40">
        <CardContent className="space-y-4 p-6">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-success" />
            <div>
              <h2 className="text-[15px] font-semibold text-foreground">Application captured</h2>
              <p className="mt-1 text-[13px] leading-relaxed text-muted">
                {result.applicationsCreated > 0
                  ? `“${title}” at ${company} was added to your Applications.`
                  : `“${title}” at ${company} was already tracked and updated to applied.`}
                {result.companiesCreated > 0 && " The company was added too."}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button asChild size="sm">
              <Link href="/applications">Open applications</Link>
            </Button>
            <Button asChild variant="secondary" size="sm">
              <Link href="/companies">Open companies</Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="space-y-5 p-5">
          <form onSubmit={onSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="share-url">Job URL</Label>
              <Input
                id="share-url"
                type="url"
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                placeholder="https://…"
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="share-title">Job title</Label>
              <Input
                id="share-title"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="e.g. DevOps Engineer"
                minLength={2}
                maxLength={160}
                required
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="share-company">Company</Label>
                <Input
                  id="share-company"
                  value={company}
                  onChange={(event) => setCompany(event.target.value)}
                  placeholder="e.g. Railway"
                  minLength={2}
                  maxLength={120}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="share-source">Portal</Label>
                <Select value={source} onValueChange={(value) => setSource(value as JobSource)}>
                  <SelectTrigger id="share-source" className="h-10">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {JOB_SOURCE_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {!initialTitle && (
              <p className="rounded-lg border border-border bg-surface-muted/60 px-3 py-2 text-[11px] leading-relaxed text-muted">
                We couldn’t read the title from the shared text. Add it above before saving.
              </p>
            )}

            {error && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-danger/15 bg-danger-soft px-3 py-2.5 text-[12px] leading-relaxed text-danger"
              >
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <Button type="submit" className="h-11 w-full" disabled={saving}>
              {saving ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Saving…
                </>
              ) : (
                <>
                  <Save className="h-4 w-4" />
                  Save as applied
                </>
              )}
            </Button>
          </form>
        </CardContent>
      </Card>

      <div className="flex flex-wrap gap-2">
        <Button asChild variant="secondary" size="sm">
          <Link href="/jobs">
            <Radar className="h-3.5 w-3.5" />
            Job Radar
          </Link>
        </Button>
        <Button asChild variant="ghost" size="sm">
          <Link href="/">
            <ArrowLeft className="h-3.5 w-3.5" />
            Dashboard
          </Link>
        </Button>
        {url && (
          <Button asChild variant="ghost" size="sm">
            <a href={url} target="_blank" rel="noreferrer">
              <ExternalLink className="h-3.5 w-3.5" />
              Open posting
            </a>
          </Button>
        )}
      </div>
    </div>
  );
}
