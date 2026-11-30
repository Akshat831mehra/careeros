import { NextResponse } from "next/server";
import { recordPortalOpen } from "@/lib/portal-open";
import { getSessionUserId } from "@/lib/session";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(_request: Request, { params }: RouteContext) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  try {
    const result = await recordPortalOpen(userId, { applicationId: id });
    if ("error" in result) {
      return NextResponse.json({ error: "Application not found" }, { status: 404 });
    }
    return NextResponse.json(result);
  } catch (error) {
    console.error("Record application open failed", error);
    return NextResponse.json({ error: "Could not record portal open" }, { status: 500 });
  }
}
