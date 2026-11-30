import { NextResponse } from "next/server";
import { ensureDefaultTemplates } from "@/lib/email";
import { prisma } from "@/lib/prisma";
import { getSessionUserId } from "@/lib/session";
import { firstZodMessage, isZodError, templateCreateSchema } from "@/lib/validations";

export async function GET() {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const templates = await ensureDefaultTemplates(userId);
    return NextResponse.json({ templates });
  } catch (error) {
    console.error("Load templates failed", error);
    return NextResponse.json({ error: "Could not load templates. Please try again." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const data = templateCreateSchema.parse(await request.json());
    const template = await prisma.emailTemplate.create({
      data: {
        userId,
        name: data.name,
        category: data.category,
        subject: data.subject,
        body: data.body,
        isDefault: data.isDefault,
      },
    });
    return NextResponse.json({ template }, { status: 201 });
  } catch (error) {
    return NextResponse.json(
      { error: firstZodMessage(error, "Could not save template. Please try again.") },
      { status: isZodError(error) ? 400 : 500 },
    );
  }
}
