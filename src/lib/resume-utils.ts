export const RESUME_MAX_FILE_SIZE = 10 * 1024 * 1024;
export const PDF_MIME_TYPE = "application/pdf";
export const DOCX_MIME_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export type ResumeKind = "pdf" | "docx";

export class ResumeUploadError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export function sanitizeResumeFileName(fileName: string) {
  const safe = fileName
    .split(/[\\/]/)
    .pop()
    ?.replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/^\.+/, "")
    .slice(0, 120);
  return safe || "resume.pdf";
}

export function resumeTitleFromFileName(fileName: string) {
  const base = sanitizeResumeFileName(fileName)
    .replace(/\.(pdf|docx)$/i, "")
    .replace(/[._-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return base.length >= 2 ? base.slice(0, 120) : "Resume";
}

function kindFromFile(file: File): ResumeKind | null {
  const extension = file.name.split(".").pop()?.toLowerCase();
  if (extension === "pdf" || file.type === PDF_MIME_TYPE) return "pdf";
  if (extension === "docx" || file.type === DOCX_MIME_TYPE) return "docx";
  return null;
}

export function validateResumeUpload(file: File): ResumeKind {
  if (file.size === 0) {
    throw new ResumeUploadError("That file is empty. Choose a PDF or DOCX file.", 400);
  }
  if (file.size > RESUME_MAX_FILE_SIZE) {
    throw new ResumeUploadError("File is too large. The limit is 10 MB.", 413);
  }

  const kind = kindFromFile(file);
  if (!kind) {
    throw new ResumeUploadError("Only PDF and DOCX files are accepted.", 400);
  }
  if (
    file.type &&
    file.type !== "application/octet-stream" &&
    file.type !== PDF_MIME_TYPE &&
    file.type !== DOCX_MIME_TYPE
  ) {
    throw new ResumeUploadError("Only PDF and DOCX files are accepted.", 400);
  }

  return kind;
}

/** Kept for backward compatibility with older call sites. */
export function validatePdfUpload(file: File) {
  const kind = validateResumeUpload(file);
  if (kind !== "pdf") {
    throw new ResumeUploadError("This action accepts PDF files only.", 400);
  }
}

export function hasPdfSignature(bytes: Uint8Array) {
  if (bytes.length < 5) return false;
  return String.fromCharCode(...bytes.subarray(0, 5)) === "%PDF-";
}

/** DOCX files are ZIP archives; all ZIP variants start with the `PK` marker. */
export function hasDocxSignature(bytes: Uint8Array) {
  if (bytes.length < 2) return false;
  return bytes[0] === 0x50 && bytes[1] === 0x4b;
}

export function hasResumeSignature(bytes: Uint8Array, kind: ResumeKind) {
  return kind === "pdf" ? hasPdfSignature(bytes) : hasDocxSignature(bytes);
}

export function mimeTypeForResumeKind(kind: ResumeKind) {
  return kind === "pdf" ? PDF_MIME_TYPE : DOCX_MIME_TYPE;
}
