import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { CsvParseError, parseCsvRecords } from "@/lib/csv";
import {
  ImportRowError,
  importKeys,
  isImportResource,
  normalizeKeyPart,
  parseImportRow,
  type ImportResource,
} from "@/lib/data-import";
import { getSessionUserId } from "@/lib/session";

const MAX_ROWS = 1000;
const MAX_FILE_BYTES = 2 * 1024 * 1024;

const jsonBodySchema = z.object({
  resource: z.string(),
  rows: z.array(z.record(z.string(), z.unknown())).min(1, "No rows to import").max(MAX_ROWS, `Import at most ${MAX_ROWS} rows at a time`),
});

type ImportPayload = { resource: ImportResource; rows: Array<Record<string, unknown>>; rowOffset: number };

/** Import CSV (multipart) or JSON rows. Every record is scoped to the session user. */
export async function POST(request: Request) {
  const userId = await getSessionUserId();
  if (!userId) return Response.json({ error: "Unauthorized" }, { status: 401 });

  let payload: ImportPayload;

  try {
    const contentType = request.headers.get("content-type") ?? "";
    if (contentType.toLowerCase().includes("multipart/form-data")) {
      const form = await request.formData();
      const resourceValue = form.get("resource");
      const file = form.get("file");

      if (typeof resourceValue !== "string" || !isImportResource(resourceValue)) {
        return Response.json({ error: "Choose a supported resource to import." }, { status: 400 });
      }
      if (!(file instanceof File)) {
        return Response.json({ error: "Attach a CSV file to import." }, { status: 400 });
      }
      if (file.size === 0) return Response.json({ error: "The CSV file is empty." }, { status: 400 });
      if (file.size > MAX_FILE_BYTES) {
        return Response.json({ error: "CSV files must be smaller than 2 MB." }, { status: 400 });
      }

      const { records } = parseCsvRecords(await file.text());
      if (records.length === 0) return Response.json({ error: "The CSV file has no data rows." }, { status: 400 });
      if (records.length > MAX_ROWS) {
        return Response.json({ error: `Import at most ${MAX_ROWS} rows at a time.` }, { status: 400 });
      }
      payload = { resource: resourceValue, rows: records, rowOffset: 2 };
    } else {
      const body = jsonBodySchema.parse(await request.json());
      if (!isImportResource(body.resource)) {
        return Response.json({ error: "Choose a supported resource to import." }, { status: 400 });
      }
      payload = { resource: body.resource, rows: body.rows, rowOffset: 1 };
    }
  } catch (error) {
    if (error instanceof z.ZodError) {
      return Response.json({ error: error.issues[0]?.message ?? "Invalid import data" }, { status: 400 });
    }
    if (error instanceof CsvParseError) {
      return Response.json({ error: error.message }, { status: 400 });
    }
    console.error("Reading import payload failed", error);
    return Response.json({ error: "Could not read the import data. Please try again." }, { status: 400 });
  }

  return runImport(userId, payload);
}

async function runImport(userId: string, payload: ImportPayload) {
  const { resource, rows, rowOffset } = payload;
  const existingKeys = await loadExistingKeys(userId, resource);

  const companiesById = new Map<string, string>();
  const companyRows = await prisma.company.findMany({
    where: { userId },
    select: { id: true, name: true },
  });
  for (const company of companyRows) companiesById.set(normalizeKeyPart(company.name), company.id);

  async function findOrCreateCompanyId(name: string) {
    const normalized = normalizeKeyPart(name);
    const existing = companiesById.get(normalized);
    if (existing) return existing;
    const company = await prisma.company.create({ data: { userId, name: name.trim() } });
    companiesById.set(normalized, company.id);
    if (resource !== "companies") existingKeys.add(importKeys.company(company.name));
    return company.id;
  }

  let created = 0;
  let skipped = 0;
  const errors: string[] = [];

  for (const [index, row] of rows.entries()) {
    const rowNumber = index + rowOffset;
    try {
      const parsed = parseImportRow(resource, row);
      if (existingKeys.has(parsed.key)) {
        skipped += 1;
        continue;
      }

      switch (parsed.resource) {
        case "companies": {
          const company = await prisma.company.create({ data: { ...parsed.data, userId } });
          companiesById.set(normalizeKeyPart(company.name), company.id);
          break;
        }
        case "contacts": {
          const companyId = parsed.companyName ? await findOrCreateCompanyId(parsed.companyName) : null;
          await prisma.contact.create({ data: { ...parsed.data, userId, companyId } });
          break;
        }
        case "applications": {
          const companyId = await findOrCreateCompanyId(parsed.companyName);
          const { dateApplied, nextFollowUp, ...data } = parsed.data;
          await prisma.application.create({
            data: {
              ...data,
              userId,
              companyId,
              dateApplied: dateApplied ? new Date(dateApplied) : null,
              nextFollowUp: nextFollowUp ? new Date(nextFollowUp) : null,
            },
          });
          break;
        }
        case "tasks": {
          const companyId = parsed.companyName ? await findOrCreateCompanyId(parsed.companyName) : null;
          const { dueDate, completedAt, ...data } = parsed.data;
          await prisma.task.create({
            data: {
              ...data,
              userId,
              companyId,
              dueDate: dueDate ? new Date(dueDate) : null,
              completedAt: completedAt ? new Date(completedAt) : null,
            },
          });
          break;
        }
        case "events": {
          const companyId = parsed.companyName ? await findOrCreateCompanyId(parsed.companyName) : null;
          const { startAt, endAt, ...data } = parsed.data;
          await prisma.calendarEvent.create({
            data: {
              ...data,
              userId,
              companyId,
              startAt: new Date(startAt),
              endAt: endAt ? new Date(endAt) : null,
            },
          });
          break;
        }
      }

      existingKeys.add(parsed.key);
      created += 1;
    } catch (error) {
      if (error instanceof ImportRowError) {
        errors.push(`Row ${rowNumber}: ${error.message}`);
      } else {
        console.error(`Import row ${rowNumber} failed`, error);
        errors.push(`Row ${rowNumber}: Could not save this row. Check its values and try again.`);
      }
    }
  }

  return Response.json({ created, skipped, errors });
}

async function loadExistingKeys(userId: string, resource: ImportResource): Promise<Set<string>> {
  switch (resource) {
    case "companies": {
      const rows = await prisma.company.findMany({ where: { userId }, select: { name: true } });
      return new Set(rows.map((row) => importKeys.company(row.name)));
    }
    case "contacts": {
      const rows = await prisma.contact.findMany({
        where: { userId },
        select: { fullName: true, email: true, company: { select: { name: true } } },
      });
      return new Set(rows.map((row) => importKeys.contact(row.email, row.fullName, row.company?.name)));
    }
    case "applications": {
      const rows = await prisma.application.findMany({
        where: { userId },
        select: { title: true, postingUrl: true, company: { select: { name: true } } },
      });
      return new Set(rows.map((row) => importKeys.application(row.company.name, row.title, row.postingUrl)));
    }
    case "tasks": {
      const rows = await prisma.task.findMany({ where: { userId }, select: { title: true, dueDate: true } });
      return new Set(rows.map((row) => importKeys.task(row.title, row.dueDate)));
    }
    case "events": {
      const rows = await prisma.calendarEvent.findMany({ where: { userId }, select: { title: true, startAt: true } });
      return new Set(rows.map((row) => importKeys.event(row.title, row.startAt)));
    }
  }
}
