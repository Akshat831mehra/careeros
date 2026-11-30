import {
  ApplicationStatus,
  CompanyStatus,
  ContactType,
  EventType,
  Priority,
  RelationshipStatus,
  TaskStatus,
  WorkMode,
} from "@prisma/client";
import { z } from "zod";
import {
  applicationCreateSchema,
  companyCreateSchema,
  contactCreateSchema,
  eventCreateSchema,
  taskCreateSchema,
  type ApplicationCreateInput,
  type CompanyCreateInput,
  type ContactCreateInput,
  type EventCreateInput,
  type TaskCreateInput,
} from "@/lib/validations";

/** Resources that can be imported from CSV or JSON rows. */
export const IMPORT_RESOURCES = ["companies", "contacts", "applications", "tasks", "events"] as const;
export type ImportResource = (typeof IMPORT_RESOURCES)[number];

export function isImportResource(value: unknown): value is ImportResource {
  return typeof value === "string" && (IMPORT_RESOURCES as readonly string[]).includes(value);
}

/** A validation failure with a message that is safe to show to the user. */
export class ImportRowError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImportRowError";
  }
}

function normalizeHeader(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

/** Case/whitespace-insensitive comparison used for company lookup and dedupe. */
export function normalizeKeyPart(value: unknown): string {
  if (value == null) return "";
  return String(value).trim().toLowerCase().replace(/\s+/g, " ");
}

type FieldAlias = { canonical: string; aliases: string[] };

const FIELD_ALIASES: Record<ImportResource, FieldAlias[]> = {
  companies: [
    { canonical: "name", aliases: ["name", "company", "company_name"] },
    { canonical: "website", aliases: ["website", "site", "url"] },
    { canonical: "careersUrl", aliases: ["careers_url", "careers", "careers_page"] },
    { canonical: "linkedinUrl", aliases: ["linkedin_url", "linkedin", "linkedin_profile"] },
    { canonical: "logoUrl", aliases: ["logo_url", "logo", "image_url"] },
    { canonical: "industry", aliases: ["industry", "sector"] },
    { canonical: "location", aliases: ["location", "city", "hq"] },
    { canonical: "size", aliases: ["size", "employees", "company_size"] },
    { canonical: "priority", aliases: ["priority"] },
    { canonical: "status", aliases: ["status", "company_status"] },
    { canonical: "notes", aliases: ["notes", "note", "description"] },
  ],
  contacts: [
    { canonical: "fullName", aliases: ["full_name", "fullname", "name", "contact_name"] },
    { canonical: "company", aliases: ["company", "company_name", "organization", "employer"] },
    { canonical: "designation", aliases: ["designation", "title", "role", "job_title", "position"] },
    { canonical: "department", aliases: ["department", "team"] },
    { canonical: "email", aliases: ["email", "email_address", "mail"] },
    { canonical: "linkedinUrl", aliases: ["linkedin_url", "linkedin", "linkedin_profile"] },
    { canonical: "phone", aliases: ["phone", "phone_number", "mobile"] },
    { canonical: "avatarUrl", aliases: ["avatar_url", "photo_url", "avatar"] },
    { canonical: "type", aliases: ["type", "contact_type"] },
    { canonical: "relationship", aliases: ["relationship", "relationship_status", "status"] },
    { canonical: "notes", aliases: ["notes", "note"] },
  ],
  applications: [
    { canonical: "title", aliases: ["title", "job_title", "role", "position"] },
    { canonical: "company", aliases: ["company", "company_name", "organization"] },
    {
      canonical: "postingUrl",
      aliases: ["posting_url", "job_url", "job_posting_url", "url", "link"],
    },
    { canonical: "careersUrl", aliases: ["careers_url", "careers"] },
    { canonical: "description", aliases: ["description", "summary"] },
    { canonical: "location", aliases: ["location", "city"] },
    { canonical: "workMode", aliases: ["work_mode", "workmode", "mode"] },
    { canonical: "employmentType", aliases: ["employment_type", "employmenttype", "type"] },
    { canonical: "salaryRange", aliases: ["salary_range", "salary", "compensation"] },
    { canonical: "dateApplied", aliases: ["date_applied", "applied_at", "applied_on", "applied"] },
    { canonical: "status", aliases: ["status", "application_status"] },
    { canonical: "nextFollowUp", aliases: ["next_follow_up", "next_followup", "follow_up", "follow_up_date"] },
    { canonical: "referralSource", aliases: ["referral_source", "referral", "source"] },
    { canonical: "notes", aliases: ["notes", "note"] },
  ],
  tasks: [
    { canonical: "title", aliases: ["title", "task", "task_title", "name"] },
    { canonical: "company", aliases: ["company", "company_name", "organization"] },
    { canonical: "description", aliases: ["description", "notes", "note"] },
    { canonical: "priority", aliases: ["priority"] },
    { canonical: "dueDate", aliases: ["due_date", "due", "deadline", "due_on"] },
    { canonical: "status", aliases: ["status", "task_status"] },
    { canonical: "completedAt", aliases: ["completed_at", "completed_on", "completed"] },
  ],
  events: [
    { canonical: "title", aliases: ["title", "event", "event_title", "name"] },
    { canonical: "type", aliases: ["type", "event_type"] },
    { canonical: "startAt", aliases: ["start_at", "start_date", "start", "date", "when", "datetime"] },
    { canonical: "endAt", aliases: ["end_at", "end_date", "end"] },
    { canonical: "allDay", aliases: ["all_day", "allday", "all_day_event"] },
    { canonical: "company", aliases: ["company", "company_name", "organization"] },
    { canonical: "description", aliases: ["description", "notes", "note"] },
    { canonical: "completed", aliases: ["completed", "done"] },
  ],
};

/** Map arbitrary header names (CSV or JSON keys) onto canonical field names. */
function mapRow(resource: ImportResource, row: Record<string, unknown>): Record<string, string | undefined> {
  const normalized: Record<string, string> = {};
  for (const [key, value] of Object.entries(row)) {
    if (value == null) continue;
    normalized[normalizeHeader(key)] = typeof value === "string" ? value.trim() : String(value);
  }

  const mapped: Record<string, string | undefined> = {};
  for (const field of FIELD_ALIASES[resource]) {
    const value = field.aliases
      .map((alias) => normalized[normalizeHeader(alias)])
      .find((candidate) => candidate != null && candidate.trim() !== "");
    mapped[field.canonical] = value?.trim() || undefined;
  }
  return mapped;
}

function parseSchema<T>(schema: { parse: (input: unknown) => T }, input: unknown, label: string): T {
  try {
    return schema.parse(input);
  } catch (error) {
    if (error instanceof z.ZodError) {
      const issue = error.issues[0];
      const field = issue?.path.filter((part) => typeof part === "string").join(".");
      throw new ImportRowError(field ? `${field}: ${issue.message}` : (issue?.message ?? `Invalid ${label}`));
    }
    throw new ImportRowError(`Invalid ${label}`);
  }
}

function text(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function enumValue<T extends string>(
  value: string | undefined,
  allowed: readonly T[],
  fallback: T,
  field: string,
): T {
  const raw = value?.trim().toUpperCase().replace(/[\s-]+/g, "_");
  if (!raw) return fallback;
  const match = allowed.find((candidate) => candidate === raw)
    ?? allowed.find((candidate) => candidate.replaceAll("_", " ") === raw.replaceAll("_", " "));
  if (!match) throw new ImportRowError(`Invalid ${field} "${value}". Use ${allowed.join(", ")}.`);
  return match;
}

function booleanValue(value: string | undefined, fallback: boolean, field: string): boolean {
  if (!value) return fallback;
  const raw = value.trim().toLowerCase();
  if (["true", "yes", "y", "1"].includes(raw)) return true;
  if (["false", "no", "n", "0"].includes(raw)) return false;
  throw new ImportRowError(`Invalid ${field} "${value}". Use true or false.`);
}

function dateValue(value: string | undefined, field: string, required = false): string | undefined {
  const raw = value?.trim();
  if (!raw) {
    if (required) throw new ImportRowError(`${field} is required`);
    return undefined;
  }

  let candidate = raw;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) candidate = `${raw}T00:00:00Z`;
  else if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/.test(raw)) candidate = `${raw.replace(" ", "T")}Z`;
  else candidate = raw.replace(" ", "T");

  const date = new Date(candidate);
  if (Number.isNaN(date.getTime())) {
    throw new ImportRowError(`${field} must be a valid date (YYYY-MM-DD or an ISO date-time)`);
  }
  return date.toISOString();
}

function dateKey(value: string | Date | null | undefined): string {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toISOString();
}

/** Natural keys used both for newly parsed rows and for existing database rows. */
export const importKeys = {
  company: (name: string) => `company:${normalizeKeyPart(name)}`,
  contact: (email: string | null | undefined, fullName: string, companyName?: string | null) =>
    email?.trim()
      ? `contact:email:${email.trim().toLowerCase()}`
      : `contact:name:${normalizeKeyPart(fullName)}|${normalizeKeyPart(companyName ?? "")}`,
  application: (companyName: string, title: string, postingUrl?: string | null) =>
    `application:${normalizeKeyPart(companyName)}|${normalizeKeyPart(title)}|${postingUrl?.trim().toLowerCase() ?? ""}`,
  task: (title: string, dueDate?: string | Date | null) =>
    `task:${normalizeKeyPart(title)}|${dateKey(dueDate)}`,
  event: (title: string, startAt: string | Date) =>
    `event:${normalizeKeyPart(title)}|${dateKey(startAt)}`,
};

export type ImportRowResultMap = {
  companies: { resource: "companies"; data: CompanyCreateInput; companyName: null; key: string };
  contacts: {
    resource: "contacts";
    data: Omit<ContactCreateInput, "companyId">;
    companyName: string | null;
    key: string;
  };
  applications: {
    resource: "applications";
    data: Omit<ApplicationCreateInput, "companyId">;
    companyName: string;
    key: string;
  };
  tasks: {
    resource: "tasks";
    data: Omit<TaskCreateInput, "companyId" | "contactId" | "applicationId">;
    companyName: string | null;
    key: string;
  };
  events: {
    resource: "events";
    data: Omit<EventCreateInput, "companyId" | "contactId" | "applicationId">;
    companyName: string | null;
    key: string;
  };
};

export type ImportRowResult = ImportRowResultMap[ImportResource];

function parseCompanyRow(mapped: Record<string, string | undefined>): ImportRowResultMap["companies"] {
  const data = parseSchema(
    companyCreateSchema,
    {
      name: mapped.name,
      logoUrl: text(mapped.logoUrl),
      website: text(mapped.website),
      careersUrl: text(mapped.careersUrl),
      linkedinUrl: text(mapped.linkedinUrl),
      industry: text(mapped.industry),
      location: text(mapped.location),
      size: text(mapped.size),
      priority: enumValue(mapped.priority, Object.values(Priority), Priority.MEDIUM, "priority"),
      status: enumValue(mapped.status, Object.values(CompanyStatus), CompanyStatus.TARGET, "status"),
      notes: text(mapped.notes),
    },
    "company",
  );
  return { resource: "companies", data, companyName: null, key: importKeys.company(data.name) };
}

function parseContactRow(mapped: Record<string, string | undefined>): ImportRowResultMap["contacts"] {
  const parsed = parseSchema(
    contactCreateSchema,
    {
      fullName: mapped.fullName,
      avatarUrl: text(mapped.avatarUrl),
      companyId: null,
      designation: text(mapped.designation),
      department: text(mapped.department),
      email: text(mapped.email),
      linkedinUrl: text(mapped.linkedinUrl),
      phone: text(mapped.phone),
      type: enumValue(mapped.type, Object.values(ContactType), ContactType.OTHER, "type"),
      relationship: enumValue(
        mapped.relationship,
        Object.values(RelationshipStatus),
        RelationshipStatus.NOT_CONTACTED,
        "relationship",
      ),
      notes: text(mapped.notes),
    },
    "contact",
  );
  const { companyId: _companyId, ...data } = parsed;
  void _companyId;
  const companyName = mapped.company ?? null;
  return {
    resource: "contacts",
    data,
    companyName,
    key: importKeys.contact(data.email, data.fullName, companyName),
  };
}

function parseApplicationRow(mapped: Record<string, string | undefined>): ImportRowResultMap["applications"] {
  if (!mapped.company) throw new ImportRowError("Company is required for an application");
  const parsed = parseSchema(
    applicationCreateSchema,
    {
      companyId: "pending",
      title: mapped.title,
      description: text(mapped.description),
      postingUrl: text(mapped.postingUrl),
      careersUrl: text(mapped.careersUrl),
      location: text(mapped.location),
      workMode: enumValue(mapped.workMode, Object.values(WorkMode), WorkMode.REMOTE, "work mode"),
      employmentType: mapped.employmentType,
      salaryRange: text(mapped.salaryRange),
      dateApplied: dateValue(mapped.dateApplied, "Date applied"),
      resumeId: null,
      referralSource: text(mapped.referralSource),
      status: enumValue(mapped.status, Object.values(ApplicationStatus), ApplicationStatus.INTERESTED, "status"),
      nextFollowUp: dateValue(mapped.nextFollowUp, "Next follow-up"),
      notes: text(mapped.notes),
    },
    "application",
  );
  const { companyId: _companyId, ...data } = parsed;
  void _companyId;
  return {
    resource: "applications",
    data,
    companyName: mapped.company,
    key: importKeys.application(mapped.company, data.title, data.postingUrl),
  };
}

function parseTaskRow(mapped: Record<string, string | undefined>): ImportRowResultMap["tasks"] {
  const parsed = parseSchema(
    taskCreateSchema,
    {
      title: mapped.title,
      description: text(mapped.description),
      priority: enumValue(mapped.priority, Object.values(Priority), Priority.MEDIUM, "priority"),
      dueDate: dateValue(mapped.dueDate, "Due date"),
      companyId: null,
      contactId: null,
      applicationId: null,
      status: enumValue(mapped.status, Object.values(TaskStatus), TaskStatus.PENDING, "status"),
      completedAt: dateValue(mapped.completedAt, "Completed at"),
    },
    "task",
  );
  const { companyId: _companyId, contactId: _contactId, applicationId: _applicationId, ...data } = parsed;
  void _companyId;
  void _contactId;
  void _applicationId;
  return {
    resource: "tasks",
    data,
    companyName: mapped.company ?? null,
    key: importKeys.task(data.title, data.dueDate),
  };
}

function parseEventRow(mapped: Record<string, string | undefined>): ImportRowResultMap["events"] {
  const parsed = parseSchema(
    eventCreateSchema,
    {
      title: mapped.title,
      type: enumValue(mapped.type, Object.values(EventType), EventType.CUSTOM, "type"),
      startAt: dateValue(mapped.startAt, "Start date/time", true),
      endAt: dateValue(mapped.endAt, "End date/time"),
      allDay: booleanValue(mapped.allDay, false, "All day"),
      companyId: null,
      contactId: null,
      applicationId: null,
      description: text(mapped.description),
      completed: booleanValue(mapped.completed, false, "Completed"),
    },
    "event",
  );
  const { companyId: _companyId, contactId: _contactId, applicationId: _applicationId, ...data } = parsed;
  void _companyId;
  void _contactId;
  void _applicationId;
  return {
    resource: "events",
    data,
    companyName: mapped.company ?? null,
    key: importKeys.event(data.title, data.startAt),
  };
}

/**
 * Normalize and validate one import row. Throws `ImportRowError` with a
 * user-facing message; the route adds the row number before returning it.
 */
export function parseImportRow<R extends ImportResource>(
  resource: R,
  row: Record<string, unknown>,
): ImportRowResultMap[R] {
  const mapped = mapRow(resource, row);
  switch (resource) {
    case "companies":
      return parseCompanyRow(mapped) as ImportRowResultMap[R];
    case "contacts":
      return parseContactRow(mapped) as ImportRowResultMap[R];
    case "applications":
      return parseApplicationRow(mapped) as ImportRowResultMap[R];
    case "tasks":
      return parseTaskRow(mapped) as ImportRowResultMap[R];
    case "events":
      return parseEventRow(mapped) as ImportRowResultMap[R];
    default:
      throw new ImportRowError("Unsupported resource");
  }
}
