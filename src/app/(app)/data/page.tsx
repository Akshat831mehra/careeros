import type { Metadata } from "next";
import { PageHeader } from "@/components/modules/page-header";
import { DataManager } from "@/components/data/data-manager";
import { requireUser } from "@/lib/session";

// This route reads the user session on every request; allow it to block navigation.
export const instant = false;

export const metadata: Metadata = { title: "Import & Export" };

export default async function DataPage() {
  await requireUser();

  return (
    <div className="animate-fade-in">
      <PageHeader
        eyebrow="Your data"
        title="Import & Export"
        description="Bring your job search in from CSV, or take a private backup of everything in CareerOS."
      />
      <DataManager />
    </div>
  );
}
