"use client";

import * as React from "react";
import { Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export type BulkStatusOption = { value: string; label: string };

/** Sticky selection bar. All mutations are performed by the parent workspace. */
export function BulkActionsBar({
  count,
  onClear,
  onDelete,
  onStatusChange,
  statusOptions = [],
  busy = false,
}: {
  count: number;
  onClear: () => void;
  onDelete: () => Promise<void> | void;
  onStatusChange?: (value: string) => Promise<void> | void;
  statusOptions?: BulkStatusOption[];
  busy?: boolean;
}) {
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [statusValue, setStatusValue] = React.useState("");

  if (count === 0) return null;

  return (
    <>
      <div className="fixed bottom-4 left-1/2 z-40 w-[calc(100%-2rem)] max-w-2xl -translate-x-1/2 lg:left-[calc(50%+122px)]">
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface-elevated/95 px-3 py-2 shadow-float backdrop-blur animate-slide-up">
          <span className="inline-flex items-center gap-2 whitespace-nowrap text-[11.5px] font-medium text-foreground">
            <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-md bg-brand px-1 text-[10px] font-semibold text-brand-foreground tabular-nums">
              {count}
            </span>
            selected
          </span>

          {onStatusChange && statusOptions.length > 0 && (
            <Select
              value={statusValue || undefined}
              disabled={busy}
              onValueChange={(value) => {
                setStatusValue("");
                void onStatusChange(value);
              }}
            >
              <SelectTrigger
                className="h-7 w-auto min-w-[130px] text-[11px]"
                aria-label="Change status of selected rows"
              >
                <SelectValue placeholder="Change status…" />
              </SelectTrigger>
              <SelectContent>
                {statusOptions.map((option) => (
                  <SelectItem key={option.value} value={option.value} className="text-[11.5px]">
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}

          <div className="ml-auto flex items-center gap-1.5">
            <Button size="xs" variant="ghost" onClick={onClear} disabled={busy}>
              <X className="h-3 w-3" />
              Clear
            </Button>
            <Button size="xs" variant="destructive" onClick={() => setDeleteOpen(true)} disabled={busy}>
              <Trash2 className="h-3 w-3" />
              Delete
            </Button>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={`Delete ${count} selected ${count === 1 ? "record" : "records"}?`}
        description="This removes the selected records and their linked activity. This cannot be undone."
        confirmLabel="Delete selected"
        pendingLabel="Deleting…"
        onConfirm={onDelete}
      />
    </>
  );
}
