import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUserId } from "@/lib/session";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: RouteContext) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const application = await prisma.application.findFirst({
    where: { id, userId },
    select: { id: true },
  });
  if (!application) return NextResponse.json({ error: "Application not found" }, { status: 404 });

  const searchParams = new URL(request.url).searchParams;
  const page = Math.max(1, Number.parseInt(searchParams.get("page") ?? "1", 10) || 1);
  const pageSize = Math.min(100, Math.max(1, Number.parseInt(searchParams.get("pageSize") ?? "50", 10) || 50));

  const [events, total] = await prisma.$transaction([
    prisma.applicationEvent.findMany({
      where: { userId, applicationId: application.id },
      orderBy: [{ eventDate: "desc" }, { createdAt: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.applicationEvent.count({ where: { userId, applicationId: application.id } }),
  ]);

  return NextResponse.json({ events, total, page, pageSize, totalPages: Math.ceil(total / pageSize) });
}
