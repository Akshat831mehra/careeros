import { NextResponse } from "next/server";
import { z } from "zod";
import { OutreachSendError, sendOutreachNow } from "@/lib/outreach-send";
import { getSessionUserId } from "@/lib/session";
import { firstZodMessage, isZodError } from "@/lib/validations";

type RouteContext = { params: Promise<{ id: string }> };

const sendSchema = z.object({
  body: z.string().trim().min(1, "Message is required").nullable().optional(),
  subject: z.string().trim().max(200).nullable().optional(),
});

export async function POST(request: Request, { params }: RouteContext) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;

  try {
    const payload = await request.json().catch(() => ({}));
    const data = sendSchema.parse(payload ?? {});
    const result = await sendOutreachNow({ userId, outreachId: id, body: data.body, subject: data.subject });
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof OutreachSendError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (isZodError(error)) {
      return NextResponse.json({ error: firstZodMessage(error, "Invalid send request") }, { status: 400 });
    }
    console.error("Send outreach failed", error);
    return NextResponse.json({ error: "Could not send outreach. Please try again." }, { status: 500 });
  }
}
