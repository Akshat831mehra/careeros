import { readFile } from "node:fs/promises";
import { prisma } from "@/lib/prisma";
import {
  extractResumeText,
  ResumeParseError,
  suggestProfileFromResume,
  type ResumeProfileSuggestions,
} from "@/lib/resume-parser";
import { resolveResumeStoragePath } from "@/lib/resume-storage";
import { getSessionUserId } from "@/lib/session";

type ParseRouteContext = { params: Promise<{ id: string }> };

const MAX_REMOTE_BYTES = 20 * 1024 * 1024;
const TEXT_PREVIEW_LENGTH = 600;

function errorResponse(message: string, status: number) {
  return Response.json({ error: message }, { status });
}

async function readStoredResume(userId: string, storagePath: string) {
  try {
    return await readFile(resolveResumeStoragePath(userId, storagePath));
  } catch {
    return null;
  }
}

async function readRemoteResume(url: string) {
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    });
    if (!response.ok || !response.body) return null;
    const declaredLength = Number(response.headers.get("content-length") ?? 0);
    if (declaredLength > MAX_REMOTE_BYTES) return null;

    const buffer = Buffer.from(await response.arrayBuffer());
    return buffer.length <= MAX_REMOTE_BYTES ? buffer : null;
  } catch {
    return null;
  }
}

export async function POST(_request: Request, { params }: ParseRouteContext) {
  const userId = await getSessionUserId();
  if (!userId) return errorResponse("Unauthorized", 401);

  const { id } = await params;
  if (!id) return errorResponse("Resume id is required", 400);

  try {
    const resume = await prisma.resume.findFirst({
      where: { id, userId },
      select: {
        id: true,
        fileName: true,
        fileUrl: true,
        mimeType: true,
        storagePath: true,
      },
    });
    if (!resume) return errorResponse("Resume not found", 404);

    const buffer = resume.storagePath
      ? await readStoredResume(userId, resume.storagePath)
      : /^https?:\/\//i.test(resume.fileUrl)
        ? await readRemoteResume(resume.fileUrl)
        : null;

    if (!buffer) {
      return errorResponse(
        "This resume file is no longer available. Upload the file again to parse it.",
        404,
      );
    }

    const text = await extractResumeText(buffer, resume.mimeType, resume.fileName);
    if (!text.trim()) {
      return errorResponse(
        "No readable text was found. Image-only resumes need OCR before they can be parsed.",
        400,
      );
    }

    await prisma.resume.update({
      where: { id: resume.id },
      data: { parsedText: text, parsedAt: new Date() },
    });

    const suggestions: ResumeProfileSuggestions = suggestProfileFromResume(text);
    return Response.json({ suggestions, textPreview: text.slice(0, TEXT_PREVIEW_LENGTH) });
  } catch (error) {
    if (error instanceof ResumeParseError) return errorResponse(error.message, error.status);
    console.error("Resume parse failed", error);
    return errorResponse("Could not parse this resume. Please try again.", 500);
  }
}
