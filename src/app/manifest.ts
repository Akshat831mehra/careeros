import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "CareerOS — Job Search CRM",
    short_name: "CareerOS",
    description: "Search jobs and capture applications from anywhere.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    display_override: ["standalone", "minimal-ui"],
    orientation: "portrait-primary",
    background_color: "#f7f7f8",
    theme_color: "#17181c",
    lang: "en",
    categories: ["productivity", "business"],
    icons: [
      {
        src: "/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
    shortcuts: [
      {
        name: "Job Radar",
        short_name: "Job Radar",
        description: "Search and capture jobs",
        url: "/jobs",
      },
      {
        name: "Applications",
        short_name: "Applications",
        description: "Open your application pipeline",
        url: "/applications",
      },
      {
        name: "Tasks & Follow-ups",
        short_name: "Tasks",
        description: "Review upcoming follow-ups",
        url: "/tasks",
      },
    ],
    // Android Chrome shows CareerOS in the system share sheet. The share page
    // reads the URL/title/text params and runs the same capture flow as Job Radar.
    share_target: {
      action: "/share",
      method: "GET",
      enctype: "application/x-www-form-urlencoded",
      params: {
        title: "title",
        text: "text",
        url: "url",
      },
    },
  };
}
