import { prisma } from "@/lib/prisma";
import { stringifyCsv, type CsvCell } from "@/lib/csv";
import { getSessionUserId } from "@/lib/session";

/** Private, per-user data export. Never cached. */
export async function GET(request: Request) {
  const userId = await getSessionUserId();
  if (!userId) {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }

  const url = new URL(request.url);
  const format = (url.searchParams.get("format") ?? "json").toLowerCase();

  if (format === "json") {
    const [
      profile,
      companies,
      contacts,
      applications,
      resumes,
      outreach,
      emailTemplates,
      events,
      tasks,
      savedSearches,
      jobCaptures,
      activities,
    ] = await Promise.all([
      prisma.candidateProfile.findUnique({ where: { userId } }),
      prisma.company.findMany({ where: { userId }, orderBy: { createdAt: "asc" } }),
      prisma.contact.findMany({ where: { userId }, orderBy: { createdAt: "asc" } }),
      prisma.application.findMany({ where: { userId }, orderBy: { createdAt: "asc" } }),
      prisma.resume.findMany({
        where: { userId },
        select: {
          id: true,
          name: true,
          fileName: true,
          fileUrl: true,
          fileSize: true,
          mimeType: true,
          storagePath: true,
          isDefault: true,
          parsedAt: true,
          createdAt: true,
          updatedAt: true,
        },
        orderBy: { createdAt: "asc" },
      }),
      prisma.outreach.findMany({ where: { userId }, orderBy: { createdAt: "asc" } }),
      prisma.emailTemplate.findMany({ where: { userId }, orderBy: { createdAt: "asc" } }),
      prisma.calendarEvent.findMany({ where: { userId }, orderBy: { createdAt: "asc" } }),
      prisma.task.findMany({ where: { userId }, orderBy: { createdAt: "asc" } }),
      prisma.savedSearch.findMany({ where: { userId }, orderBy: { createdAt: "asc" } }),
      prisma.jobCapture.findMany({ where: { userId }, orderBy: { createdAt: "asc" } }),
      prisma.activityLog.findMany({ where: { userId }, orderBy: { createdAt: "asc" } }),
    ]);

    const backup = {
      app: "CareerOS",
      version: 1,
      exportedAt: new Date().toISOString(),
      profile,
      companies,
      contacts,
      applications,
      resumes,
      outreach,
      emailTemplates,
      events,
      tasks,
      savedSearches,
      jobCaptures,
      activities,
    };

    const date = new Date().toISOString().slice(0, 10);
    return Response.json(backup, {
      headers: {
        "Cache-Control": "no-store",
        "Content-Disposition": `attachment; filename="careeros-backup-${date}.json"`,
      },
    });
  }

  if (format !== "csv") {
    return Response.json(
      { error: "Unknown export format. Use json or csv." },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  const resource = url.searchParams.get("resource");
  if (!isCsvResource(resource)) {
    return Response.json(
      { error: "Choose a CSV resource: companies, contacts, applications, tasks, events, outreach or jobCaptures." },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  const rows = await buildCsvRows(resource, userId);
  const columns = Object.keys(rows[0] ?? CSV_COLUMNS[resource]);
  const csv = stringifyCsv(rows, { columns: columns.length ? columns : CSV_COLUMNS[resource], bom: true });
  const date = new Date().toISOString().slice(0, 10);

  return new Response(csv, {
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="careeros-${resource}-${date}.csv"`,
    },
  });
}

const CSV_RESOURCES = [
  "companies",
  "contacts",
  "applications",
  "tasks",
  "events",
  "outreach",
  "jobCaptures",
] as const;
type CsvResource = (typeof CSV_RESOURCES)[number];

function isCsvResource(value: string | null): value is CsvResource {
  return value !== null && (CSV_RESOURCES as readonly string[]).includes(value);
}

const CSV_COLUMNS: Record<CsvResource, string[]> = {
  companies: [
    "name",
    "website",
    "careersUrl",
    "linkedinUrl",
    "industry",
    "location",
    "size",
    "priority",
    "status",
    "notes",
    "createdAt",
  ],
  contacts: [
    "fullName",
    "company",
    "designation",
    "department",
    "email",
    "linkedinUrl",
    "phone",
    "type",
    "relationship",
    "notes",
    "createdAt",
  ],
  applications: [
    "title",
    "company",
    "postingUrl",
    "location",
    "workMode",
    "employmentType",
    "salaryRange",
    "dateApplied",
    "status",
    "nextFollowUp",
    "referralSource",
    "notes",
    "createdAt",
  ],
  tasks: ["title", "company", "description", "priority", "dueDate", "status", "completedAt", "createdAt"],
  events: ["title", "type", "startAt", "endAt", "allDay", "company", "description", "completed", "createdAt"],
  outreach: [
    "contact",
    "company",
    "channel",
    "subject",
    "message",
    "status",
    "responseStatus",
    "sentAt",
    "nextFollowUp",
    "scheduledFor",
    "notes",
    "createdAt",
  ],
  jobCaptures: [
    "source",
    "kind",
    "status",
    "title",
    "companyName",
    "companyUrl",
    "url",
    "externalId",
    "location",
    "employmentType",
    "experienceMin",
    "experienceMax",
    "postedAt",
    "salaryText",
    "searchQuery",
    "searchLocation",
    "createdAt",
  ],
};

async function buildCsvRows(resource: CsvResource, userId: string): Promise<Array<Record<string, CsvCell>>> {
  switch (resource) {
    case "companies": {
      const companies = await prisma.company.findMany({ where: { userId }, orderBy: { name: "asc" } });
      return companies.map((company) => ({
        name: company.name,
        website: company.website,
        careersUrl: company.careersUrl,
        linkedinUrl: company.linkedinUrl,
        industry: company.industry,
        location: company.location,
        size: company.size,
        priority: company.priority,
        status: company.status,
        notes: company.notes,
        createdAt: company.createdAt,
      }));
    }
    case "contacts": {
      const contacts = await prisma.contact.findMany({
        where: { userId },
        select: {
          fullName: true,
          designation: true,
          department: true,
          email: true,
          linkedinUrl: true,
          phone: true,
          type: true,
          relationship: true,
          notes: true,
          createdAt: true,
          company: { select: { name: true } },
        },
        orderBy: { fullName: "asc" },
      });
      return contacts.map((contact) => ({
        fullName: contact.fullName,
        company: contact.company?.name ?? "",
        designation: contact.designation,
        department: contact.department,
        email: contact.email,
        linkedinUrl: contact.linkedinUrl,
        phone: contact.phone,
        type: contact.type,
        relationship: contact.relationship,
        notes: contact.notes,
        createdAt: contact.createdAt,
      }));
    }
    case "applications": {
      const applications = await prisma.application.findMany({
        where: { userId },
        select: {
          title: true,
          postingUrl: true,
          location: true,
          workMode: true,
          employmentType: true,
          salaryRange: true,
          dateApplied: true,
          status: true,
          nextFollowUp: true,
          referralSource: true,
          notes: true,
          createdAt: true,
          company: { select: { name: true } },
        },
        orderBy: { updatedAt: "desc" },
      });
      return applications.map((application) => ({
        title: application.title,
        company: application.company.name,
        postingUrl: application.postingUrl,
        location: application.location,
        workMode: application.workMode,
        employmentType: application.employmentType,
        salaryRange: application.salaryRange,
        dateApplied: application.dateApplied,
        status: application.status,
        nextFollowUp: application.nextFollowUp,
        referralSource: application.referralSource,
        notes: application.notes,
        createdAt: application.createdAt,
      }));
    }
    case "tasks": {
      const tasks = await prisma.task.findMany({
        where: { userId },
        select: {
          title: true,
          description: true,
          priority: true,
          dueDate: true,
          status: true,
          completedAt: true,
          createdAt: true,
          company: { select: { name: true } },
        },
        orderBy: { createdAt: "asc" },
      });
      return tasks.map((task) => ({
        title: task.title,
        company: task.company?.name ?? "",
        description: task.description,
        priority: task.priority,
        dueDate: task.dueDate,
        status: task.status,
        completedAt: task.completedAt,
        createdAt: task.createdAt,
      }));
    }
    case "events": {
      const events = await prisma.calendarEvent.findMany({
        where: { userId },
        select: {
          title: true,
          type: true,
          startAt: true,
          endAt: true,
          allDay: true,
          description: true,
          completed: true,
          createdAt: true,
          company: { select: { name: true } },
        },
        orderBy: { startAt: "asc" },
      });
      return events.map((event) => ({
        title: event.title,
        type: event.type,
        startAt: event.startAt,
        endAt: event.endAt,
        allDay: event.allDay,
        company: event.company?.name ?? "",
        description: event.description,
        completed: event.completed,
        createdAt: event.createdAt,
      }));
    }
    case "outreach": {
      const outreach = await prisma.outreach.findMany({
        where: { userId },
        select: {
          channel: true,
          subject: true,
          message: true,
          status: true,
          responseStatus: true,
          sentAt: true,
          nextFollowUp: true,
          scheduledFor: true,
          notes: true,
          createdAt: true,
          contact: { select: { fullName: true } },
          company: { select: { name: true } },
        },
        orderBy: { createdAt: "asc" },
      });
      return outreach.map((item) => ({
        contact: item.contact.fullName,
        company: item.company.name,
        channel: item.channel,
        subject: item.subject,
        message: item.message,
        status: item.status,
        responseStatus: item.responseStatus,
        sentAt: item.sentAt,
        nextFollowUp: item.nextFollowUp,
        scheduledFor: item.scheduledFor,
        notes: item.notes,
        createdAt: item.createdAt,
      }));
    }
    case "jobCaptures": {
      const captures = await prisma.jobCapture.findMany({ where: { userId }, orderBy: { createdAt: "desc" } });
      return captures.map((capture) => ({
        source: capture.source,
        kind: capture.kind,
        status: capture.status,
        title: capture.title,
        companyName: capture.companyName,
        companyUrl: capture.companyUrl,
        url: capture.url,
        externalId: capture.externalId,
        location: capture.location,
        employmentType: capture.employmentType,
        experienceMin: capture.experienceMin,
        experienceMax: capture.experienceMax,
        postedAt: capture.postedAt,
        salaryText: capture.salaryText,
        searchQuery: capture.searchQuery,
        searchLocation: capture.searchLocation,
        createdAt: capture.createdAt,
      }));
    }
  }
}
