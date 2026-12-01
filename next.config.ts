import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Isolated E2E runs get their own build/lock directory so they can coexist
  // with a developer server without sharing Next's single-instance lock.
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  // Playwright drives the dev server through 127.0.0.1; allow its HMR client.
  allowedDevOrigins: ["127.0.0.1"],
  cacheComponents: true,
  partialPrefetching: true,
  experimental: {
    instantInsights: {
      // Only segments that explicitly opt in with `instant` are validated.
      // This app is session-scoped on every route, so implicit warnings are noise.
      validationLevel: "manual-warning",
    },
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      {
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self'" },
        ],
      },
    ];
  },
};

export default nextConfig;
