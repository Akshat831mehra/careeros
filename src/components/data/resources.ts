export type ImportResource = "companies" | "contacts" | "applications" | "tasks" | "events";

export type ImportCardMeta = {
  resource: ImportResource;
  label: string;
  singular: string;
  description: string;
  columns: string[];
  sample: Record<string, string>;
  dedupe: string;
};

export const IMPORT_CARDS: ImportCardMeta[] = [
  {
    resource: "companies",
    label: "Companies",
    singular: "company",
    description: "Target companies with priority, status and website details.",
    columns: ["Name", "Website", "Industry", "Location", "Priority", "Status", "Notes"],
    sample: {
      Name: "Acme Corp",
      Website: "https://acme.example",
      Industry: "Software",
      Location: "Remote",
      Priority: "HIGH",
      Status: "TARGET",
      Notes: "Referred by Sam",
    },
    dedupe: "company name (case-insensitive)",
  },
  {
    resource: "contacts",
    label: "Contacts",
    singular: "contact",
    description: "Recruiters and hiring managers. Companies are created automatically when needed.",
    columns: ["Full Name", "Company", "Designation", "Email", "LinkedIn URL", "Type", "Relationship"],
    sample: {
      "Full Name": "Alex Rivera",
      Company: "Acme Corp",
      Designation: "Engineering Manager",
      Email: "alex@acme.example",
      "LinkedIn URL": "https://linkedin.com/in/alexrivera",
      Type: "ENGINEERING_MANAGER",
      Relationship: "NOT_CONTACTED",
    },
    dedupe: "email, or name + company",
  },
  {
    resource: "applications",
    label: "Applications",
    singular: "application",
    description: "Roles in your pipeline, including status, dates and posting links.",
    columns: ["Title", "Company", "Posting URL", "Location", "Work Mode", "Status", "Date Applied"],
    sample: {
      Title: "Senior Backend Engineer",
      Company: "Acme Corp",
      "Posting URL": "https://acme.example/jobs/123",
      Location: "Remote",
      "Work Mode": "REMOTE",
      Status: "APPLIED",
      "Date Applied": "2026-11-20",
    },
    dedupe: "company + title + posting URL",
  },
  {
    resource: "tasks",
    label: "Tasks",
    singular: "task",
    description: "Follow-ups and prep work, with optional company links.",
    columns: ["Title", "Company", "Description", "Priority", "Due Date", "Status"],
    sample: {
      Title: "Send follow-up to Alex",
      Company: "Acme Corp",
      Description: "Check back about the team structure",
      Priority: "HIGH",
      "Due Date": "2026-12-01",
      Status: "PENDING",
    },
    dedupe: "title + due date",
  },
  {
    resource: "events",
    label: "Events",
    singular: "event",
    description: "Interviews, deadlines and reminders on your calendar.",
    columns: ["Title", "Type", "Start At", "End At", "Company", "Description"],
    sample: {
      Title: "Technical interview",
      Type: "INTERVIEW",
      "Start At": "2026-12-03T10:00:00Z",
      "End At": "2026-12-03T11:00:00Z",
      Company: "Acme Corp",
      Description: "Pair programming round",
    },
    dedupe: "title + start date/time",
  },
];

export const CSV_EXPORTS = [
  { resource: "companies", label: "Companies" },
  { resource: "contacts", label: "Contacts" },
  { resource: "applications", label: "Applications" },
  { resource: "tasks", label: "Tasks" },
  { resource: "events", label: "Events" },
  { resource: "outreach", label: "Outreach" },
  { resource: "jobCaptures", label: "Captured jobs" },
] as const;
