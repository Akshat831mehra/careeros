import { NextResponse } from "next/server";
import { recordJobTitleUsage } from "@/lib/job-title-store";
import { normalizeCityNames } from "@/lib/location-utils";
import { prisma } from "@/lib/prisma";
import { requireApiUser } from "@/lib/session";
import {
  firstZodMessage,
  isZodError,
  savedSearchCreateSchema,
} from "@/lib/validations";

const DEFAULT_SAVED_SEARCH_LIMIT = 50;
const MAX_SAVED_SEARCH_LIMIT = 100;

export async function GET(request: Request) {
  const user = await requireApiUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const params = new URL(request.url).searchParams;
  const requested = Number(params.get("limit"));
  const limit = Number.isFinite(requested) && requested > 0
    ? Math.min(Math.trunc(requested), MAX_SAVED_SEARCH_LIMIT)
    : DEFAULT_SAVED_SEARCH_LIMIT;
  const cursor = params.get("cursor")?.trim() || null;

  const rows = await prisma.savedSearch.findMany({
    where: { userId: user.id },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  });

  const hasMore = rows.length > limit;
  const savedSearches = hasMore ? rows.slice(0, limit) : rows;
  return NextResponse.json({
    savedSearches,
    nextCursor: hasMore ? savedSearches[savedSearches.length - 1]?.id ?? null : null,
    limit,
  });
}

export async function POST(request: Request) {
  const user = await requireApiUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const data = savedSearchCreateSchema.parse(await request.json());
    const cities = normalizeCityNames(
      data.locations !== undefined
        ? data.locations
        : data.location
          ? [data.location]
          : [],
    );
    const savedSearch = await prisma.savedSearch.create({
      data: {
        userId: user.id,
        name: data.name,
        query: data.query,
        location: cities[0] ?? null,
        locations: cities,
        experienceMin: data.experienceMin ?? null,
        experienceMax: data.experienceMax ?? null,
        postedWithinHours: data.postedWithinHours ?? null,
        sources: data.sources,
      },
    });
    await recordJobTitleUsage(data.query);
    return NextResponse.json({ savedSearch }, { status: 201 });
  } catch (error) {
    if (!isZodError(error)) console.error("Could not create saved search", error);
    return NextResponse.json(
      { error: firstZodMessage(error, "Could not create saved search.") },
      { status: isZodError(error) ? 400 : 500 },
    );
  }
}
