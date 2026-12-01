import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import { Providers } from "@/components/providers";
import { ScrollRestoration } from "@/components/scroll-restoration";
import { THEME_INIT_SCRIPT } from "@/lib/theme";
import "./globals.css";

// Every screen is session-scoped, so render per request instead of prerendering.
export const instant = false;

export const metadata: Metadata = {
  title: {
    default: "CareerOS — Your personal command center for getting hired",
    template: "%s · CareerOS",
  },
  description:
    "CareerOS is a personal job search CRM that keeps your companies, applications, contacts, outreach and follow-ups in one calm, focused workspace.",
  applicationName: "CareerOS",
  icons: {
    icon: "/icon.svg",
    apple: "/apple-icon.png",
  },
  appleWebApp: {
    capable: true,
    title: "CareerOS",
    statusBarStyle: "default",
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f7f7f8" },
    { media: "(prefers-color-scheme: dark)", color: "#0b0b0e" },
  ],
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      data-scroll-behavior="smooth"
      className={`${GeistSans.variable} ${GeistMono.variable}`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-dvh bg-background font-sans text-foreground">
        <Providers>
          {children}
          <ScrollRestoration />
        </Providers>
      </body>
    </html>
  );
}
