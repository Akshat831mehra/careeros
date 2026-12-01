"use client";

import * as React from "react";
import { ThemeProvider } from "@/components/theme-provider";
import { Toaster } from "sonner";
import { TooltipProvider } from "@/components/ui/tooltip";

export function Providers({ children }: { children: React.ReactNode }) {
  React.useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {
        // PWA install is optional; the app works normally without it.
      });
    }
  }, []);

  return (
    <ThemeProvider>
      <TooltipProvider delayDuration={250}>
        {children}
        <Toaster
          position="bottom-right"
          toastOptions={{
            className:
              "!rounded-xl !border !border-border !bg-surface-elevated !text-foreground !shadow-float !text-[13px]",
          }}
        />
      </TooltipProvider>
    </ThemeProvider>
  );
}
