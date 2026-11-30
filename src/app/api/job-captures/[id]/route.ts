import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { getSessionUserId } from "@/lib/session";
import { jobCaptureUpdateSchema } from "@/lib/validations";

type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Context) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;

  const existing = await prisma.jobCapture.findFirst({
    where: { id, userId },
    select: { id: true },
  });
  if (!existing) return NextResponse.json({ error: "Capture not found" }, { status: 404 });

  try {
    const data = jobCaptureUpdateSchema.parse(await request.json());
    const capture = await prisma.jobCapture.update({
      where: { id },
      data: { status: data.status },
    });
    return NextResponse.json({ capture });
  } catch (error) {
    return handleApiError("Update capture failed", error, "Could not update capture.");
  }
}

export async function DELETE(_request: Request, { params }: Context) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;

  const existing = await prisma.jobCapture.findFirst({
    where: { id, userId },
    select: { id: true },
  });
  if (!existing) return NextResponse.json({ error: "Capture not found" }, { status: 404 });

  await prisma.jobCapture.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
