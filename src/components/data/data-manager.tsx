"use client";

import * as React from "react";
import { DatabaseBackup, Download, FileJson2, FileSpreadsheet, Info, Upload } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { stringifyCsv } from "@/lib/csv";
import { downloadBlob } from "./download";
import { CSV_EXPORTS, IMPORT_CARDS, type ImportCardMeta } from "./resources";

type ImportResult = { created: number; skipped: number; errors: string[] };

export function DataManager() {
  const [downloading, setDownloading] = React.useState<string | null>(null);

  async function download(format: "json" | "csv", resource?: string) {
    const key = resource ? `csv:${resource}` : "json";
    setDownloading(key);
    try {
      const params = new URLSearchParams({ format });
      if (resource) params.set("resource", resource);
      const response = await fetch(`/api/data/export?${params.toString()}`, { cache: "no-store" });
      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error ?? "Could not prepare the export.");
      }

      const disposition = response.headers.get("content-disposition");
      const filename = disposition?.match(/filename="([^"]+)"/)?.[1]
        ?? `careeros-${resource ?? "backup"}-${new Date().toISOString().slice(0, 10)}.${format === "json" ? "json" : "csv"}`;
      downloadBlob(
        await response.blob(),
        filename,
        format === "json" ? "application/json" : "text/csv;charset=utf-8",
      );
      toast.success("Download started");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not prepare the export.");
    } finally {
      setDownloading(null);
    }
  }

  return (
    <div className="mt-5 space-y-5">
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-info-soft text-info">
              <DatabaseBackup className="h-4 w-4" />
            </span>
            <CardTitle>Full backup</CardTitle>
            <Badge variant="info" className="ml-auto">JSON</Badge>
          </div>
          <CardDescription>
            Download everything tied to your account — profile, companies, contacts, applications, resumes metadata,
            outreach, templates, calendar, tasks, searches, captured jobs and activity.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button size="sm" variant="brand" disabled={downloading !== null} onClick={() => void download("json")}>
            {downloading === "json" ? (
              <Download className="h-3.5 w-3.5 animate-pulse" />
            ) : (
              <FileJson2 className="h-3.5 w-3.5" />
            )}
            Download private backup
          </Button>
          <p className="mt-2 text-[10.5px] leading-relaxed text-muted">
            The file contains your private job-search data. Store it somewhere safe.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <CardTitle>Spreadsheet exports</CardTitle>
            <Badge variant="outline" className="ml-auto">CSV</Badge>
          </div>
          <CardDescription>
            Export one resource at a time for spreadsheets or to re-import into another CareerOS account.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap gap-2">
            {CSV_EXPORTS.map((item) => (
              <Button
                key={item.resource}
                size="xs"
                variant="secondary"
                disabled={downloading !== null}
                onClick={() => void download("csv", item.resource)}
              >
                <Download className="h-3 w-3" />
                {item.label}
              </Button>
            ))}
          </div>
        </CardContent>
      </Card>

      <section aria-labelledby="import-heading">
        <div id="import-heading">
          <h2 className="text-[15px] font-semibold tracking-[-0.02em] text-foreground">Import from CSV</h2>
          <p className="mt-0.5 text-[11.5px] text-muted">
            Upload a CSV with a header row. Column names are matched case-insensitively.
          </p>
        </div>
        <div className="mt-3 flex items-start gap-2 rounded-lg border border-border bg-surface-muted/40 px-3 py-2 text-[10.5px] leading-relaxed text-muted">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand" />
          <span>
            Imports are scoped to your account. Companies referenced by contacts, applications, tasks and events are
            created automatically when they do not exist yet; rows matching a natural key are skipped instead of
            duplicated.
          </span>
        </div>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {IMPORT_CARDS.map((meta) => (
            <ImportCard key={meta.resource} meta={meta} />
          ))}
        </div>
      </section>
    </div>
  );
}

function ImportCard({ meta }: { meta: ImportCardMeta }) {
  const inputId = React.useId();
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [file, setFile] = React.useState<File | null>(null);
  const [result, setResult] = React.useState<ImportResult | null>(null);
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [pending, setPending] = React.useState(false);

  function downloadTemplate() {
    const csv = stringifyCsv([meta.sample], { columns: meta.columns, bom: true });
    downloadBlob(csv, `careeros-${meta.resource}-template.csv`);
    toast.success(`${meta.label} template downloaded`);
  }

  async function handleImport() {
    if (!file) {
      toast.error("Choose a CSV file first");
      return;
    }
    setPending(true);
    try {
      const formData = new FormData();
      formData.set("resource", meta.resource);
      formData.set("file", file);

      const response = await fetch("/api/data/import", { method: "POST", body: formData });
      const data = (await response.json().catch(() => ({}))) as ImportResult & { error?: string };
      if (!response.ok) throw new Error(data.error ?? "Could not import this file.");

      setResult({ created: data.created ?? 0, skipped: data.skipped ?? 0, errors: data.errors ?? [] });
      setFile(null);
      if (inputRef.current) inputRef.current.value = "";
      toast.success(
        `Imported ${data.created ?? 0} ${data.created === 1 ? meta.singular : meta.label.toLowerCase()}${
          data.skipped ? ` · ${data.skipped} skipped` : ""
        }`,
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not import this file.");
      throw error; // keeps the confirmation dialog open
    } finally {
      setPending(false);
    }
  }

  return (
    <Card className="flex h-full flex-col">
      <CardHeader>
        <div className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-soft text-brand">
            <FileSpreadsheet className="h-4 w-4" />
          </span>
          <CardTitle>{meta.label}</CardTitle>
          <Badge variant="outline" className="ml-auto">CSV</Badge>
        </div>
        <CardDescription>{meta.description}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-3">
        <div className="space-y-1.5">
          <Label htmlFor={inputId}>CSV file</Label>
          <Input
            id={inputId}
            ref={inputRef}
            type="file"
            accept=".csv,text/csv"
            disabled={pending}
            onChange={(event) => {
              setFile(event.target.files?.[0] ?? null);
              setResult(null);
            }}
            className="h-auto cursor-pointer px-2 py-1.5 text-[11.5px] file:mr-2 file:rounded-md file:border-0 file:bg-brand-soft file:px-2 file:py-1 file:text-[11px] file:font-medium file:text-brand"
          />
        </div>

        <div className="min-w-0">
          <p className="text-[10px] font-medium uppercase tracking-[0.06em] text-muted">Required column</p>
          <p className="mt-1 break-words font-mono text-[10.5px] text-muted-strong">{meta.columns[0]}</p>
          <p className="mt-1 text-[10px] leading-relaxed text-muted">
            Optional: {meta.columns.slice(1).join(", ")} · Duplicates: {meta.dedupe}
          </p>
        </div>

        <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
          <Button size="xs" variant="brand" disabled={!file || pending} onClick={() => setConfirmOpen(true)}>
            <Upload className="h-3 w-3" />
            Import
          </Button>
          <Button size="xs" variant="ghost" onClick={downloadTemplate}>
            Download template
          </Button>
        </div>

        {result && (
          <div className="rounded-lg border border-border bg-surface-muted/50 p-2.5" aria-live="polite">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant="success">{result.created} created</Badge>
              <Badge variant={result.skipped ? "warning" : "default"}>{result.skipped} skipped</Badge>
              <Badge variant={result.errors.length ? "danger" : "default"}>{result.errors.length} errors</Badge>
            </div>
            {result.errors.length > 0 && (
              <ul className="mt-2 max-h-32 space-y-1 overflow-y-auto text-[10.5px] leading-relaxed text-danger">
                {result.errors.slice(0, 10).map((message, index) => (
                  <li key={`${message}-${index}`}>• {message}</li>
                ))}
                {result.errors.length > 10 && <li>• …and {result.errors.length - 10} more</li>}
              </ul>
            )}
          </div>
        )}
      </CardContent>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={`Import ${meta.label.toLowerCase()}?`}
        description={`Rows that match an existing ${meta.singular} (${meta.dedupe}) will be skipped. New rows are added to your account only.`}
        confirmLabel="Import CSV"
        pendingLabel="Importing…"
        onConfirm={handleImport}
      />
    </Card>
  );
}
