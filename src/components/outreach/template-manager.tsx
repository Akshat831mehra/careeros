"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Loader2, Pencil, Plus, Sparkles, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { deleteJson, patchJson, postJson } from "@/lib/client-api";

export type TemplateRow = {
  id: string;
  name: string;
  category: string;
  subject: string;
  body: string;
  isDefault?: boolean;
};

type TemplateForm = {
  name: string;
  category: string;
  subject: string;
  body: string;
  isDefault: boolean;
};

const EMPTY_FORM: TemplateForm = {
  name: "",
  category: "Outreach",
  subject: "",
  body: "",
  isDefault: false,
};

function sortTemplates(items: TemplateRow[]) {
  return [...items].sort(
    (a, b) => Number(Boolean(b.isDefault)) - Number(Boolean(a.isDefault)) || a.name.localeCompare(b.name),
  );
}

export function TemplateManager({
  open,
  onOpenChange,
  templates,
  onTemplatesChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  templates: TemplateRow[];
  onTemplatesChange?: (templates: TemplateRow[]) => void;
}) {
  const router = useRouter();
  const [items, setItems] = React.useState(templates);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [form, setForm] = React.useState<TemplateForm>(EMPTY_FORM);
  const [pending, setPending] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [deleting, setDeleting] = React.useState<TemplateRow | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => setItems(templates), [templates]);

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    fetch("/api/templates")
      .then(async (response) => {
        const data = (await response.json()) as { templates?: TemplateRow[]; error?: string };
        if (!response.ok) throw new Error(data.error ?? "Could not load templates");
        return sortTemplates(data.templates ?? []);
      })
      .then((rows) => {
        if (cancelled) return;
        setItems(rows);
        onTemplatesChange?.(rows);
      })
      .catch((loadError: unknown) => {
        if (cancelled) return;
        toast.error(loadError instanceof Error ? loadError.message : "Could not load templates");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, onTemplatesChange]);

  React.useEffect(() => {
    if (!open) return;
    setError(null);
    setEditingId(null);
    setForm(EMPTY_FORM);
  }, [open]);

  function startNew() {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setError(null);
  }

  function startEdit(template: TemplateRow) {
    setEditingId(template.id);
    setForm({
      name: template.name,
      category: template.category,
      subject: template.subject,
      body: template.body,
      isDefault: Boolean(template.isDefault),
    });
    setError(null);
  }

  function commit(next: TemplateRow[]) {
    const sorted = sortTemplates(next);
    setItems(sorted);
    onTemplatesChange?.(sorted);
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);

    const payload: TemplateForm = {
      name: form.name.trim(),
      category: form.category.trim() || "Outreach",
      subject: form.subject.trim(),
      body: form.body.trim(),
      isDefault: form.isDefault,
    };

    try {
      const response = editingId
        ? await patchJson<{ template: TemplateRow }>(`/api/templates/${editingId}`, payload)
        : await postJson<{ template: TemplateRow }>("/api/templates", payload);
      commit(
        editingId
          ? items.map((item) => (item.id === editingId ? response.template : item))
          : [...items, response.template],
      );
      toast.success(editingId ? "Template updated" : "Template created");
      router.refresh();
      startNew();
    } catch (saveError) {
      const message = saveError instanceof Error ? saveError.message : "Could not save template";
      setError(message);
      toast.error(message);
    } finally {
      setPending(false);
    }
  }

  async function handleDelete() {
    if (!deleting) return;
    try {
      await deleteJson(`/api/templates/${deleting.id}`);
      commit(items.filter((item) => item.id !== deleting.id));
      if (editingId === deleting.id) startNew();
      toast.success("Template deleted");
      router.refresh();
    } catch (deleteError) {
      toast.error(deleteError instanceof Error ? deleteError.message : "Could not delete template");
      throw deleteError;
    }
  }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-4xl gap-0 p-0">
          <DialogHeader className="border-b border-border bg-surface-muted/40">
            <DialogTitle>Email templates</DialogTitle>
            <DialogDescription>
              Reusable starting points for outreach. Use {"{{firstName}}"}, {"{{company}}"}, {"{{role}}"} and {"{{yourName}}"} as placeholders.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSubmit}>
            <div className="grid max-h-[65vh] overflow-y-auto md:grid-cols-[240px_1fr]">
              <div className="border-b border-border bg-surface-muted/20 p-3 md:border-b-0 md:border-r">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-[10px] font-medium uppercase tracking-[0.08em] text-muted">Your templates</span>
                  <Button type="button" size="xs" variant="ghost" onClick={startNew}>
                    <Plus className="h-3 w-3" />
                    New
                  </Button>
                </div>
                {loading ? (
                  <div className="flex items-center gap-2 px-2 py-6 text-[11px] text-muted">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Loading…
                  </div>
                ) : items.length === 0 ? (
                  <div className="px-2 py-6 text-center text-[11px] leading-relaxed text-muted">
                    No templates yet. Create one or open this dialog again to load the starter set.
                  </div>
                ) : (
                  <div className="max-h-48 space-y-1 overflow-y-auto md:max-h-[48vh]">
                    {items.map((template) => (
                      <div
                        key={template.id}
                        className={`group flex items-center gap-1 rounded-lg px-2 py-2 transition-colors ${
                          editingId === template.id ? "bg-brand-soft" : "hover:bg-surface-hover"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => startEdit(template)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <span className="block truncate text-[12px] font-medium text-foreground">{template.name}</span>
                          <span className="mt-0.5 block truncate text-[10px] text-muted">{template.category}</span>
                        </button>
                        {template.isDefault && (
                          <Badge variant="outline" className="shrink-0 text-[9px]">Starter</Badge>
                        )}
                        <Button
                          type="button"
                          size="icon-xs"
                          variant="ghost"
                          aria-label={`Delete ${template.name}`}
                          className="shrink-0 opacity-60 transition-opacity group-hover:opacity-100"
                          onClick={() => setDeleting(template)}
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-4 p-5">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <Label className="mb-1.5 block" htmlFor="template-name">Name</Label>
                    <Input
                      id="template-name"
                      required
                      value={form.name}
                      onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}
                      placeholder="Cold outreach"
                    />
                  </div>
                  <div>
                    <Label className="mb-1.5 block" htmlFor="template-category">Category</Label>
                    <Input
                      id="template-category"
                      required
                      value={form.category}
                      onChange={(event) => setForm((current) => ({ ...current, category: event.target.value }))}
                      placeholder="Outreach"
                    />
                  </div>
                </div>
                <div>
                  <Label className="mb-1.5 block" htmlFor="template-subject">Subject</Label>
                  <Input
                    id="template-subject"
                    value={form.subject}
                    onChange={(event) => setForm((current) => ({ ...current, subject: event.target.value }))}
                    placeholder="Quick question about the {{role}} role"
                  />
                </div>
                <div>
                  <Label className="mb-1.5 block" htmlFor="template-body">Body</Label>
                  <Textarea
                    id="template-body"
                    required
                    rows={9}
                    value={form.body}
                    onChange={(event) => setForm((current) => ({ ...current, body: event.target.value }))}
                    placeholder="Hi {{firstName}}, …"
                  />
                </div>
                <label className="flex w-fit cursor-pointer items-center gap-2 text-[11.5px] text-muted-strong">
                  <input
                    type="checkbox"
                    checked={form.isDefault}
                    onChange={(event) => setForm((current) => ({ ...current, isDefault: event.target.checked }))}
                    className="h-3.5 w-3.5 accent-brand"
                  />
                  Mark as a starter template
                </label>
                <div className="flex items-center gap-1.5 text-[10px] text-muted">
                  <Sparkles className="h-3 w-3 text-brand" />
                  Placeholders are filled with the contact, company, role and your profile name when sending.
                </div>
                {error && (
                  <div className="rounded-lg border border-danger/15 bg-danger-soft px-3 py-2 text-[12px] text-danger">{error}</div>
                )}
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" size="sm" onClick={() => onOpenChange(false)} disabled={pending}>
                Close
              </Button>
              <Button type="submit" size="sm" variant="brand" disabled={pending || loading}>
                {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Pencil className="h-3.5 w-3.5" />}
                {pending ? "Saving…" : editingId ? "Save changes" : "Create template"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(next) => !next && setDeleting(null)}
        title="Delete template?"
        description={`"${deleting?.name ?? ""}" will be removed from your templates. Existing outreach messages are not affected.`}
        onConfirm={handleDelete}
      />
    </>
  );
}
