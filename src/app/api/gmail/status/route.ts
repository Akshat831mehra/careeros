import { NextResponse } from "next/server";
import { getGmailStatus } from "@/lib/gmail-status";
import { getSessionUserId } from "@/lib/session";

export async function GET() {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json(await getGmailStatus(userId));
}
