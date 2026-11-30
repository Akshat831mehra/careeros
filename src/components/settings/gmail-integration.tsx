"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { formatDistanceToNow } from "date-fns";
import { CheckCircle2, ExternalLink, Loader2, Mail, RefreshCw, ShieldCheck, Unplug } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { postJson } from "@/lib/client-api";
import type { GmailStatusData } from "@/lib/gmail-status";
import { safeExternalHttpUrl } from "@/lib/safe-external-url";

const ERROR_MESSAGES: Record<string, string> = {
  config: "Gmail is missing server configuration. Ask your administrator to check the OAuth and encryption settings.",
  authorization_denied: "Google connection was cancelled.",
  invalid_state: "The Gmail connection request expired. Please try again.",
  missing_code: "Google did not return an authorization code.",
  connection_failed: "Gmail could not be connected. Please try again.",
};

export function GmailIntegration({
  initial,
  notice,
  error,
}: {
  initial: GmailStatusData;
  notice?: string;
  error?: string;
}) {
  const router = useRouter();
  const [status, setStatus] = React.useState(initial);
  const [pendingEndpoint, setPendingEndpoint] = React.useState<string | null>(null);

  async function refreshStatus() {
    const response = await fetch("/api/gmail/status", { cache: "no-store" });
    if (!response.ok) throw new Error("Could not refresh Gmail status");
    setStatus((await response.json()) as GmailStatusData);
    router.refresh();
  }

  async function runAction(endpoint: string, successMessage: string) {
    setPendingEndpoint(endpoint);
    try {
      await postJson(endpoint, {});
      await refreshStatus();
      toast.success(successMessage);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gmail action failed");
    } finally {
      setPendingEndpoint(null);
    }
  }

  const connection = status.connection;
  const ready = status.config.oauth && status.config.encryption && status.config.pubsub;

  return (
    <div className="space-y-3">
      {notice === "connected" && (
        <p className="flex items-center gap-1.5 rounded-md border border-success/20 bg-success-soft/40 px-2.5 py-2 text-[10.5px] text-success">
          <CheckCircle2 className="h-3 w-3" /> Gmail connected. A first sync has been queued.
        </p>
      )}
      {error && (
        <p className="rounded-md border border-danger/20 bg-danger-soft/40 px-2.5 py-2 text-[10.5px] text-danger">
          {ERROR_MESSAGES[error] ?? "Gmail connection failed."}
        </p>
      )}

      <div className="flex items-center gap-3 rounded-lg border border-border bg-surface-muted/40 px-3 py-2.5">
        <span className="flex h-7 w-7 items-center justify-center rounded-md border border-border bg-surface text-muted">
          <Mail className="h-3 w-3" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <p className="text-[11.5px] font-medium text-foreground">Gmail</p>
            {connection ? (
              <Badge variant={connection.status === "ACTIVE" ? "success" : "warning"}>
                {connection.status === "ACTIVE" ? "Connected" : "Needs attention"}
              </Badge>
            ) : (
              <Badge variant="outline">Not connected</Badge>
            )}
          </div>
          <p className="mt-0.5 truncate text-[10px] text-muted">
            {connection
              ? `${connection.email} · read-only confirmation detection`
              : "Detect application confirmations with read-only access"}
          </p>
          {connection?.lastSyncAt && (
            <p className="mt-0.5 text-[9.5px] text-muted">
              Last sync {formatDistanceToNow(new Date(connection.lastSyncAt), { addSuffix: true })}
            </p>
          )}
          {connection?.lastError && (
            <p className="mt-0.5 truncate text-[9.5px] text-danger">{connection.lastError}</p>
          )}
        </div>
        {connection ? (
          <div className="flex shrink-0 gap-1.5">
            <Button
              size="xs"
              variant="secondary"
              disabled={pendingEndpoint !== null}
              onClick={() => void runAction("/api/gmail/sync", "Gmail sync queued")}
            >
              {pendingEndpoint === "/api/gmail/sync" ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <RefreshCw className="h-3 w-3" />
              )}
              Sync
            </Button>
            <Button
              size="xs"
              variant="ghost"
              disabled={pendingEndpoint !== null}
              onClick={() => void runAction("/api/gmail/disconnect", "Gmail disconnected")}
            >
              <Unplug className="h-3 w-3" />
              Disconnect
            </Button>
          </div>
        ) : ready ? (
            <Button size="xs" variant="brand" asChild>
              <a href="/api/gmail/connect">
                Connect
                <ExternalLink className="h-3 w-3" />
              </a>
            </Button>
          ) : (
            <Button size="xs" variant="brand" disabled>
              Connect
            </Button>
          )}
      </div>

      <div className="flex items-start gap-2 rounded-md border border-border bg-surface-muted/30 px-2.5 py-2">
        <ShieldCheck className="mt-0.5 h-3 w-3 shrink-0 text-brand" />
        <p className="text-[9.5px] leading-relaxed text-muted">
          CareerOS requests only <code>gmail.readonly</code>. Refresh tokens are encrypted at rest,
          email bodies are read on demand and never stored, and opening Gmail never submits an
          application.
        </p>
      </div>
      {!ready && (
        <p className="text-[9.5px] text-muted">
          Gmail needs server configuration for OAuth, token encryption, and Pub/Sub before it can
          be connected.
        </p>
      )}

      {status.pendingDetections.length > 0 && (
        <div className="space-y-2 rounded-lg border border-warning/20 bg-warning-soft/30 p-2.5">
          <p className="text-[10.5px] font-medium text-foreground">
            Email confirmations to review ({status.pendingDetections.length})
          </p>
          {status.pendingDetections.map((detection) => {
            const confirmEndpoint = `/api/gmail/detections/${detection.id}/confirm`;
            const dismissEndpoint = `/api/gmail/detections/${detection.id}/dismiss`;
            const postingUrl = safeExternalHttpUrl(detection.postingUrl);
            return (
              <div
                key={detection.id}
                className="rounded-md border border-border bg-surface px-2.5 py-2"
              >
                <p className="text-[11px] font-medium text-foreground">
                  {detection.detectedCompany ?? "Unknown company"}
                  {detection.detectedTitle ? ` · ${detection.detectedTitle}` : ""}
                </p>
                <p className="mt-0.5 text-[9.5px] text-muted">
                  {detection.confidence != null ? `${detection.confidence}% confidence · ` : ""}
                  {formatDistanceToNow(new Date(detection.receivedAt), { addSuffix: true })}
                  {detection.notes ? ` · ${detection.notes}` : ""}
                </p>
                {postingUrl && (
                  <a
                    href={postingUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-1 inline-flex items-center gap-1 text-[9.5px] text-brand hover:underline"
                  >
                    View posting <ExternalLink className="h-2.5 w-2.5" />
                  </a>
                )}
                <div className="mt-2 flex gap-1.5">
                  <Button
                    size="xs"
                    variant="brand"
                    disabled={pendingEndpoint !== null}
                    onClick={() => void runAction(confirmEndpoint, "Confirmation applied")}
                  >
                    Confirm applied
                  </Button>
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={pendingEndpoint !== null}
                    onClick={() => void runAction(dismissEndpoint, "Detection dismissed")}
                  >
                    Dismiss
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
