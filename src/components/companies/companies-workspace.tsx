"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowDown,
  ArrowUp,
  Building2,
  ExternalLink,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { BulkActionsBar } from "@/components/modules/bulk-actions-bar";
import { ListToolbar } from "@/components/modules/list-toolbar";
import { CompanyFormDialog, type CompanyFormValues } from "@/components/companies/company-form-dialog";
import { deleteJson, patchJson } from "@/lib/client-api";
import { safeExternalHttpUrl } from "@/lib/safe-external-url";
import {
  COMPANY_STATUS_LABELS,
  COMPANY_STATUS_OPTIONS,
  COMPANY_STATUS_VARIANTS,
  PRIORITY_LABELS,
  PRIORITY_OPTIONS,
  PRIORITY_VARIANTS,
} from "@/lib/constants";
import { cn, formatDate, initials } from "@/lib/utils";

export type CompanyRow = CompanyFormValues & {
  id: string;
  name: string;
  priority: "HIGH" | "MEDIUM" | "LOW";
  status: "TARGET" | "CONTACTED" | "APPLIED" | "NOT_INTERESTED";
  createdAt: Date | string;
  _count: { applications: number; contacts: number; outreach: number };
};

type SortKey = "name" | "priority" | "status" | "applications" | "createdAt";
type SortDirection = "asc" | "desc";

const SORT_LABELS: Record<SortKey, string> = {
  name: "Company",
  priority: "Priority",
  status: "Status",
  applications: "Applications",
  createdAt: "Added",
};

const PRIORITY_WEIGHT = { HIGH: 3, MEDIUM: 2, LOW: 1 } as const;

export function CompaniesWorkspace({ companies }: { companies: CompanyRow[] }) {
  const router = useRouter();
  const [sortKey, setSortKey] = React.useState<SortKey>("name");
  const [sortDirection, setSortDirection] = React.useState<SortDirection>("asc");
  const [formOpen, setFormOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<CompanyRow | null>(null);
  const [deleting, setDeleting] = React.useState<CompanyRow | null>(null);
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = React.useState(false);
  const selectAllRef = React.useRef<HTMLInputElement>(null);

  const sorted = React.useMemo(() => {
    const rows = [...companies];
    rows.sort((a, b) => {
      let comparison = 0;
      switch (sortKey) {
        case "name":
          comparison = a.name.localeCompare(b.name);
          break;
        case "priority":
          comparison = PRIORITY_WEIGHT[a.priority] - PRIORITY_WEIGHT[b.priority];
          break;
        case "status":
          comparison = COMPANY_STATUS_LABELS[a.status].localeCompare(COMPANY_STATUS_LABELS[b.status]);
          break;
        case "applications":
          comparison = a._count.applications - b._count.applications;
          break;
        case "createdAt":
          comparison = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
          break;
      }
      return sortDirection === "asc" ? comparison : -comparison;
    });
    return rows;
  }, [companies, sortDirection, sortKey]);

  const activeSelectedIds = React.useMemo(
    () => [...selectedIds].filter((id) => companies.some((company) => company.id === id)),
    [companies, selectedIds],
  );
  const allVisibleSelected = sorted.length > 0 && sorted.every((row) => selectedIds.has(row.id));
  const someVisibleSelected = sorted.some((row) => selectedIds.has(row.id));

  React.useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = someVisibleSelected && !allVisibleSelected;
  }, [allVisibleSelected, someVisibleSelected]);

  function toggleSelected(id: string) {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectAll() {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (allVisibleSelected) sorted.forEach((row) => next.delete(row.id));
      else sorted.forEach((row) => next.add(row.id));
      return next;
    });
  }

  const selectionCheckboxClass =
    "h-3.5 w-3.5 shrink-0 cursor-pointer rounded border-border-strong bg-surface accent-brand";

  function toggleSort(key: SortKey) {
    if (sortKey === key) setSortDirection((current) => (current === "asc" ? "desc" : "asc"));
    else {
      setSortKey(key);
      setSortDirection("asc");
    }
  }

  function openEdit(company: CompanyRow) {
    setEditing(company);
    setFormOpen(true);
  }

  function openCreate() {
    setEditing(null);
    setFormOpen(true);
  }

  async function handleDelete() {
    if (!deleting) return;
    try {
      await deleteJson(`/api/companies/${deleting.id}`);
      toast.success(`${deleting.name} removed from your list`);
      setSelectedIds((current) => {
        const next = new Set(current);
        next.delete(deleting.id);
        return next;
      });
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not delete company");
      throw error; // keeps the confirm dialog open
    }
  }

  async function handleBulkDelete() {
    const ids = activeSelectedIds;
    if (ids.length === 0) return;
    setBulkBusy(true);
    let removed = 0;
    let failed = 0;
    for (const id of ids) {
      try {
        await deleteJson(`/api/companies/${id}`);
        removed += 1;
      } catch {
        failed += 1;
      }
    }
    setBulkBusy(false);
    if (removed) {
      toast.success(`${removed} compan${removed === 1 ? "y" : "ies"} deleted`);
      setSelectedIds(new Set());
      router.refresh();
    }
    if (failed) {
      toast.error(`Could not delete ${failed} of ${ids.length} companies`);
      throw new Error("Some deletions failed");
    }
  }

  async function handleBulkStatus(value: string) {
    const status = value as CompanyRow["status"];
    const ids = activeSelectedIds.filter((id) => companies.find((company) => company.id === id)?.status !== status);
    if (ids.length === 0) return;
    setBulkBusy(true);
    let changed = 0;
    let failed = 0;
    for (const id of ids) {
      try {
        await patchJson(`/api/companies/${id}`, { status });
        changed += 1;
      } catch {
        failed += 1;
      }
    }
    setBulkBusy(false);
    if (changed) {
      toast.success(`${changed} compan${changed === 1 ? "y" : "ies"} moved to ${COMPANY_STATUS_LABELS[status].toLowerCase()}`);
      setSelectedIds(new Set());
      router.refresh();
    }
    if (failed) toast.error(`Could not update ${failed} of ${ids.length} companies`);
  }

  function SortHeader({ sort }: { sort: SortKey }) {
    return (
      <button
        type="button"
        onClick={() => toggleSort(sort)}
        className={cn(
          "inline-flex items-center gap-1 text-[9.5px] font-medium uppercase tracking-[0.08em] transition-colors hover:text-foreground",
          sortKey === sort ? "text-foreground" : "text-muted",
        )}
      >
        {SORT_LABELS[sort]}
        {sortKey === sort &&
          (sortDirection === "asc" ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
      </button>
    );
  }

  function renderSortHeader(sort: SortKey) {
    return <SortHeader sort={sort} />;
  }

  return (
    <>
      <ListToolbar
        searchPlaceholder="Search companies, industries, locations…"
        count={companies.length}
        countLabel={companies.length === 1 ? "company" : "companies"}
        filters={[
          { key: "status", label: "Status", allLabel: "All statuses", options: COMPANY_STATUS_OPTIONS },
          { key: "priority", label: "Priority", allLabel: "All priorities", options: PRIORITY_OPTIONS },
        ]}
      >
        <Button size="sm" variant="brand" onClick={openCreate}>
          <Plus className="h-3.5 w-3.5" />
          Add company
        </Button>
      </ListToolbar>

      {sorted.length === 0 ? (
        <Card className="mt-4 flex flex-col items-center justify-center gap-2 px-5 py-16 text-center">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-soft text-brand">
            <Building2 className="h-4.5 w-4.5" />
          </span>
          <p className="mt-1 text-[13px] font-medium text-foreground">No companies found</p>
          <p className="max-w-[340px] text-[11.5px] leading-relaxed text-muted">
            Add a target company or adjust the search and filters to see more results.
          </p>
          <Button size="sm" variant="secondary" className="mt-2" onClick={openCreate}>
            <Plus className="h-3.5 w-3.5" />
            Add company
          </Button>
        </Card>
      ) : (
        <>
          {/* Desktop table */}
          <Card className="mt-4 hidden overflow-hidden md:block">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-border bg-surface-muted/60">
                    <th className="w-10 px-3 py-3">
                      <input
                        ref={selectAllRef}
                        type="checkbox"
                        checked={allVisibleSelected}
                        onChange={toggleSelectAll}
                        onClick={(event) => event.stopPropagation()}
                        aria-label="Select all companies"
                        className={selectionCheckboxClass}
                      />
                    </th>
                    <th className="px-5 py-3"><SortHeader sort="name" /></th>
                    <th className="px-3 py-3 text-[9.5px] font-medium uppercase tracking-[0.08em] text-muted">Location</th>
                    <th className="px-3 py-3">{renderSortHeader("priority")}</th>
                    <th className="px-3 py-3">{renderSortHeader("status")}</th>
                    <th className="px-3 py-3">{renderSortHeader("applications")}</th>
                    <th className="px-3 py-3 text-[9.5px] font-medium uppercase tracking-[0.08em] text-muted">Contacts</th>
                    <th className="px-3 py-3">{renderSortHeader("createdAt")}</th>
                    <th className="w-12 px-3 py-3" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {sorted.map((company) => (
                    <tr
                      key={company.id}
                      className={cn(
                        "group transition-colors hover:bg-surface-muted/50",
                        selectedIds.has(company.id) && "bg-brand-soft/40",
                      )}
                    >
                      <td className="px-3 py-3" onClick={(event) => event.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={selectedIds.has(company.id)}
                          onChange={() => toggleSelected(company.id)}
                          onClick={(event) => event.stopPropagation()}
                          aria-label={`Select ${company.name}`}
                          className={selectionCheckboxClass}
                        />
                      </td>
                      <td className="px-5 py-3">
                        <Link href={`/companies/${company.id}`} className="flex items-center gap-3">
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-muted text-[10px] font-semibold text-muted-strong">
                            {company.logoUrl ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={company.logoUrl} alt="" className="h-full w-full rounded-lg object-cover" />
                            ) : (
                              initials(company.name)
                            )}
                          </span>
                          <span className="min-w-0">
                            <span className="block truncate text-[12px] font-medium text-foreground group-hover:text-brand">
                              {company.name}
                            </span>
                            <span className="mt-0.5 block truncate text-[10px] text-muted">
                              {company.industry || "No industry"}
                            </span>
                          </span>
                        </Link>
                      </td>
                      <td className="max-w-[180px] truncate px-3 py-3 text-[11.5px] text-muted-strong">
                        {company.location || "—"}
                      </td>
                      <td className="px-3 py-3">
                        <Badge variant={PRIORITY_VARIANTS[company.priority]}>{PRIORITY_LABELS[company.priority]}</Badge>
                      </td>
                      <td className="px-3 py-3">
                        <Badge variant={COMPANY_STATUS_VARIANTS[company.status]}>
                          {COMPANY_STATUS_LABELS[company.status]}
                        </Badge>
                      </td>
                      <td className="px-3 py-3 text-[11.5px] tabular-nums text-muted-strong">
                        {company._count.applications}
                      </td>
                      <td className="px-3 py-3 text-[11.5px] tabular-nums text-muted-strong">
                        {company._count.contacts}
                      </td>
                      <td className="px-3 py-3 text-[11px] text-muted">{formatDate(company.createdAt)}</td>
                      <td className="px-3 py-3">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon-xs" aria-label={`Actions for ${company.name}`}>
                              <MoreHorizontal className="h-4 w-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem asChild>
                              <Link href={`/companies/${company.id}`}>View details</Link>
                            </DropdownMenuItem>
                            {safeExternalHttpUrl(company.website) && (
                              <DropdownMenuItem asChild>
                                <a href={safeExternalHttpUrl(company.website) ?? undefined} target="_blank" rel="noreferrer">
                                  Open website
                                  <ExternalLink className="ml-auto h-3 w-3" />
                                </a>
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuSeparator />
                            <DropdownMenuItem onSelect={() => openEdit(company)}>
                              <Pencil className="h-3 w-3" />
                              Edit company
                            </DropdownMenuItem>
                            <DropdownMenuItem className="text-danger" onSelect={() => setDeleting(company)}>
                              <Trash2 className="h-3 w-3" />
                              Delete company
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          {/* Mobile cards */}
          <div className="mt-4 space-y-2 md:hidden">
            {sorted.map((company) => (
              <Card key={company.id} className={cn("p-3", selectedIds.has(company.id) && "bg-brand-soft/40")}>
                <div className="flex items-start gap-3">
                  <input
                    type="checkbox"
                    checked={selectedIds.has(company.id)}
                    onChange={() => toggleSelected(company.id)}
                    onClick={(event) => event.stopPropagation()}
                    aria-label={`Select ${company.name}`}
                    className={cn(selectionCheckboxClass, "mt-2.5")}
                  />
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-muted text-[10px] font-semibold text-muted-strong">
                    {initials(company.name)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <Link href={`/companies/${company.id}`} className="text-[12.5px] font-medium text-foreground">
                      {company.name}
                    </Link>
                    <p className="mt-0.5 truncate text-[10.5px] text-muted">
                      {[company.industry, company.location].filter(Boolean).join(" · ") || "No details yet"}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <Badge variant={COMPANY_STATUS_VARIANTS[company.status]}>
                        {COMPANY_STATUS_LABELS[company.status]}
                      </Badge>
                      <Badge variant={PRIORITY_VARIANTS[company.priority]}>
                        {PRIORITY_LABELS[company.priority]} priority
                      </Badge>
                    </div>
                    <p className="mt-2 text-[10px] text-muted">
                      {company._count.applications} applications · {company._count.contacts} contacts
                    </p>
                  </div>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon-xs" aria-label={`Actions for ${company.name}`}>
                        <MoreHorizontal className="h-4 w-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem asChild>
                        <Link href={`/companies/${company.id}`}>View details</Link>
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => openEdit(company)}>
                        <Pencil className="h-3 w-3" />
                        Edit company
                      </DropdownMenuItem>
                      <DropdownMenuItem className="text-danger" onSelect={() => setDeleting(company)}>
                        <Trash2 className="h-3 w-3" />
                        Delete company
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </Card>
            ))}
          </div>
        </>
      )}

      <BulkActionsBar
        count={activeSelectedIds.length}
        onClear={() => setSelectedIds(new Set())}
        onDelete={handleBulkDelete}
        onStatusChange={handleBulkStatus}
        statusOptions={COMPANY_STATUS_OPTIONS}
        busy={bulkBusy}
      />

      <CompanyFormDialog
        key={`${formOpen ? "open" : "closed"}-${editing?.id ?? "new"}`}
        open={formOpen}
        onOpenChange={setFormOpen}
        company={editing}
      />
      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={`Delete ${deleting?.name ?? "company"}?`}
        description="This removes the company and its applications, outreach and linked activity. This cannot be undone."
        onConfirm={handleDelete}
      />
    </>
  );
}
