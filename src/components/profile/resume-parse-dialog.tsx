"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, Loader2, RotateCw, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { patchJson, postJson } from "@/lib/client-api";
import type { ResumeProfileSuggestions } from "@/lib/resume-parser";

type ParseResponse = {
  suggestions: ResumeProfileSuggestions;
  textPreview: string;
};

const TEXT_FIELDS = [
  "headline",
  "currentDesignation",
  "currentCompany",
  "totalExperience",
  "location",
  "phone",
  "linkedinUrl",
  "githubUrl",
  "portfolioUrl",
] as const;

function Field({
  label,
  name,
  defaultValue,
  type = "text",
  placeholder,
  className,
  hint,
}: {
  label: string;
  name: string;
  defaultValue: string;
  type?: string;
  placeholder?: string;
  className?: string;
  hint?: string;
}) {
  const id = React.useId();
  return (
    <div className={className}>
      <Label className="mb-1.5 block" htmlFor={id}>
        {label}
      </Label>
      <Input
        id={id}
        name={name}
        type={type}
        defaultValue={defaultValue}
        placeholder={placeholder ?? "Not found in resume"}
        maxLength={240}
      />
      {hint && <p className="mt-1 text-[10px] text-muted">{hint}</p>}
    </div>
  );
}

export function ResumeParseDialog({ resumeId, resumeName }: { resumeId: string; resumeName?: string }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [parsing, setParsing] = React.useState(false);
  const [applying, setApplying] = React.useState(false);
  const [result, setResult] = React.useState<ParseResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const inFlight = React.useRef(false);

  const parse = React.useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setParsing(true);
    setError(null);
    setResult(null);
    try {
      const data = await postJson<ParseResponse>(`/api/resumes/${resumeId}/parse`, {});
      setResult(data);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not parse this resume.");
    } finally {
      inFlight.current = false;
      setParsing(false);
    }
  }, [resumeId]);

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (next && !result) void parse();
  }

  async function applyToProfile(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    const payload: Record<string, string | string[]> = {};

    for (const field of TEXT_FIELDS) {
      const value = String(fd.get(field) ?? "").trim();
      if (value) payload[field] = value;
    }
    const skills = String(fd.get("skills") ?? "")
      .split(",")
      .map((skill) => skill.trim())
      .filter(Boolean)
      .slice(0, 20);
    if (skills.length) payload.skills = skills;

    if (!Object.keys(payload).length) {
      toast.error("Add at least one detail before applying");
      return;
    }

    setApplying(true);
    try {
      await patchJson("/api/profile", payload);
      toast.success("Profile updated from resume");
      setOpen(false);
      router.refresh();
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "Could not update your profile.");
    } finally {
      setApplying(false);
    }
  }

  const suggestions = result?.suggestions;
  const foundCount = suggestions
    ? [
        suggestions.headline,
        suggestions.currentDesignation,
        suggestions.currentCompany,
        suggestions.totalExperience,
        suggestions.location,
        suggestions.linkedinUrl,
        suggestions.githubUrl,
        suggestions.portfolioUrl,
        suggestions.phone,
        suggestions.skills.length ? "skills" : null,
      ].filter(Boolean).length
    : 0;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" variant="secondary" size="sm" aria-label={`Parse ${resumeName ?? "resume"}`}>
          <Sparkles className="h-3.5 w-3.5" />
          Parse resume
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-2xl gap-0 p-0">
        <DialogHeader className="border-b border-border bg-surface-muted/40">
          <DialogTitle>Parse resume{resumeName ? ` · ${resumeName}` : ""}</DialogTitle>
          <DialogDescription>
            We read the stored file and suggest profile details. Review and edit everything before applying — nothing
            is saved automatically.
          </DialogDescription>
        </DialogHeader>

        {parsing && (
          <div className="flex items-center gap-2 px-6 py-10 text-[12px] text-muted">
            <Loader2 className="h-4 w-4 animate-spin text-brand" />
            Reading your resume…
          </div>
        )}

        {!parsing && error && (
          <div className="space-y-3 px-6 py-8">
            <div className="flex items-start gap-2 rounded-lg border border-danger/15 bg-danger-soft px-3 py-2 text-[12px] text-danger">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{error}</span>
            </div>
            <Button type="button" size="sm" variant="secondary" onClick={() => void parse()}>
              <RotateCw className="h-3.5 w-3.5" /> Try again
            </Button>
          </div>
        )}

        {!parsing && suggestions && (
          <form onSubmit={applyToProfile}>
            <div className="max-h-[64vh] space-y-4 overflow-y-auto p-5 sm:p-6">
              <p className="rounded-lg border border-brand/15 bg-brand-soft/40 px-3 py-2 text-[11.5px] text-foreground-soft">
                {foundCount
                  ? `Found ${foundCount} ${foundCount === 1 ? "detail" : "details"} in this resume.`
                  : "No details were detected automatically. You can still fill them in below."}
              </p>

              <Field label="Professional headline" name="headline" defaultValue={suggestions.headline ?? ""} />

              <div className="grid gap-4 sm:grid-cols-2">
                <Field
                  label="Current role"
                  name="currentDesignation"
                  defaultValue={suggestions.currentDesignation ?? ""}
                />
                <Field label="Current company" name="currentCompany" defaultValue={suggestions.currentCompany ?? ""} />
                <Field label="Total experience" name="totalExperience" defaultValue={suggestions.totalExperience ?? ""} />
                <Field label="Location" name="location" defaultValue={suggestions.location ?? ""} />
              </div>

              <Field
                label="Technical skills"
                name="skills"
                defaultValue={suggestions.skills.join(", ")}
                hint="Separate multiple skills with commas."
              />

              <div className="grid gap-4 sm:grid-cols-2">
                <Field
                  label="LinkedIn URL"
                  name="linkedinUrl"
                  type="url"
                  defaultValue={suggestions.linkedinUrl ?? ""}
                />
                <Field label="GitHub URL" name="githubUrl" type="url" defaultValue={suggestions.githubUrl ?? ""} />
                <Field
                  label="Portfolio URL"
                  name="portfolioUrl"
                  type="url"
                  defaultValue={suggestions.portfolioUrl ?? ""}
                />
                <Field label="Phone" name="phone" defaultValue={suggestions.phone ?? ""} />
              </div>

              {suggestions.email && (
                <p className="text-[10.5px] text-muted">
                  Email found in resume: <span className="text-foreground-soft">{suggestions.email}</span>. Your account
                  email is not changed.
                </p>
              )}

              <details className="rounded-lg border border-border bg-surface-muted/30 px-3 py-2">
                <summary className="cursor-pointer text-[11px] font-medium text-muted-strong">
                  Extracted text preview
                </summary>
                <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words text-[10.5px] leading-relaxed text-muted">
                  {result?.textPreview || "No text extracted."}
                </pre>
              </details>
            </div>

            <DialogFooter>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={applying || parsing}
                onClick={() => void parse()}
              >
                <RotateCw className="h-3.5 w-3.5" /> Re-parse
              </Button>
              <Button type="submit" size="sm" variant="brand" disabled={applying}>
                {applying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                {applying ? "Applying…" : "Apply to profile"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
