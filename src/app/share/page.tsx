import type { Metadata } from "next";
import { AuthShell } from "@/components/auth/auth-shell";
import { ShareCaptureForm } from "@/components/share/share-capture-form";
import { detectJobSource, findSharedUrl, guessSharedJobDetails } from "@/lib/share-capture";
import { requireUser } from "@/lib/session";

export const instant = false;

export const metadata: Metadata = { title: "Capture job" };

type ShareParams = Promise<{
  url?: string | string[];
  title?: string | string[];
  text?: string | string[];
}>;

function first(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

export default async function SharePage({ searchParams }: { searchParams: ShareParams }) {
  await requireUser();
  const params = await searchParams;
  const sharedTitle = first(params.title) ?? null;
  const sharedText = first(params.text) ?? null;
  const sharedUrl = findSharedUrl(first(params.url), sharedText, sharedTitle);
  const guessed = guessSharedJobDetails(sharedUrl, sharedText, sharedTitle);

  return (
    <AuthShell>
      <div className="w-full max-w-[520px] space-y-5">
        <div>
          <p className="mb-2 inline-flex rounded-full border border-border bg-surface px-2.5 py-1 text-[10.5px] font-medium uppercase tracking-[0.12em] text-muted">
            Shared to CareerOS
          </p>
          <h1 className="text-[24px] font-semibold tracking-[-0.035em] text-foreground">
            Capture this application
          </h1>
          <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
            Check the details, then save it as applied. We’ll create the company and application for you.
          </p>
        </div>

        <ShareCaptureForm
          initialUrl={sharedUrl ?? ""}
          initialTitle={guessed.title}
          initialCompany={guessed.company}
          initialSource={detectJobSource(sharedUrl)}
          sharedText={sharedText ?? ""}
        />
      </div>
    </AuthShell>
  );
}
