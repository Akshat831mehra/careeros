import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUserId } from "@/lib/session";
import { firstZodMessage, isZodError, templateUpdateSchema } from "@/lib/validations";

type RouteContext = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: RouteContext) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;

  try {
    const data = templateUpdateSchema.parse(await request.json());
    const existing = await prisma.emailTemplate.findFirst({
      where: { id, userId },
      select: { id: true },
    });
    if (!existing) return NextResponse.json({ error: "Template not found" }, { status: 404 });

    const template = await prisma.emailTemplate.update({
      where: { id: existing.id },
      data: { ...data, updatedAt: new Date() },
    });
    return NextResponse.json({ template });
  } catch (error) {
    return NextResponse.json(
      { error: firstZodMessage(error, "Could not update template. Please try again.") },
      { status: isZodError(error) ? 400 : 500 },
    );
  }
}

export async function DELETE(_request: Request, { params }: RouteContext) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;

  try {
    const existing = await prisma.emailTemplate.findFirst({
      where: { id, userId },
      select: { id: true },
    });
    if (!existing) return NextResponse.json({ error: "Template not found" }, { status: 404 });

    await prisma.emailTemplate.delete({ where: { id: existing.id } });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Delete template failed", error);
    return NextResponse.json({ error: "Could not delete template. Please try again." }, { status: 500 });
  }
}
