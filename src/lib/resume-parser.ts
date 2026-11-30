/**
 * Server-only resume text extraction and conservative profile suggestions.
 * Every suggested value is copied or trimmed from the document text; nothing
 * is generated or inferred from external data.
 */

import mammoth from "mammoth";
import { extractText } from "unpdf";
import { detectSkills } from "@/lib/job-match";

const PDF_MIME = "application/pdf";
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export class ResumeParseError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

export type ResumeProfileSuggestions = {
  headline: string | null;
  currentDesignation: string | null;
  currentCompany: string | null;
  totalExperience: string | null;
  location: string | null;
  skills: string[];
  linkedinUrl: string | null;
  githubUrl: string | null;
  portfolioUrl: string | null;
  email: string | null;
  phone: string | null;
};

function cleanWhitespace(value: string) {
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/[\u00a0\u200b\u200c\u200d\ufeff]/g, " ")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function singleLine(value: string | null | undefined, maxLength = 140) {
  if (!value) return null;
  const cleaned = cleanWhitespace(value)
    .replace(/\s*\n\s*/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s\-–—|•,:;]+|[\s\-–—|•,:;]+$/g, "")
    .trim();
  return cleaned ? cleaned.slice(0, maxLength) : null;
}

function normalizeUrl(value: string) {
  const cleaned = value.replace(/[),.;]+$/, "").trim();
  return /^https?:\/\//i.test(cleaned) ? cleaned : `https://${cleaned.replace(/^www\./i, "")}`;
}

/** Extracts readable text from a stored resume. Throws ResumeParseError on bad input. */
export async function extractResumeText(buffer: Buffer, mimeType: string | null, fileName: string): Promise<string> {
  const normalizedMime = (mimeType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  const extension = fileName.toLowerCase().split(".").pop() ?? "";

  const isPdf =
    normalizedMime === PDF_MIME ||
    ((!normalizedMime || normalizedMime === "application/octet-stream") && extension === "pdf");
  const isDocx =
    normalizedMime === DOCX_MIME ||
    (normalizedMime === "application/octet-stream" && extension === "docx") ||
    (!normalizedMime && extension === "docx");

  if (!isPdf && !isDocx) {
    throw new ResumeParseError("Only PDF and DOCX resumes can be parsed.");
  }
  if (!buffer.length) {
    throw new ResumeParseError("This resume file is empty.");
  }

  try {
    if (isPdf) {
      const { text } = await extractText(new Uint8Array(buffer), { mergePages: true });
      // PDF line breaks often split hyphenated words; keep the hyphen intact.
      return cleanWhitespace(text.replace(/-\s*\n\s*/g, "-"));
    }

    const result = await mammoth.extractRawText({ buffer });
    return cleanWhitespace(result.value);
  } catch (error) {
    console.error("Resume text extraction failed", error);
    throw new ResumeParseError("Could not read this resume. Make sure it is a valid PDF or DOCX file.");
  }
}

function labelledValue(lines: string[], label: RegExp) {
  for (const line of lines) {
    const match = label.exec(line);
    if (match?.[1]) {
      const value = singleLine(match[1]);
      if (value) return value;
    }
  }
  return null;
}

function findEmail(text: string) {
  const match = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i.exec(text);
  return match ? match[0].replace(/[.,;]+$/, "") : null;
}

function findPhone(text: string) {
  const patterns = [
    /(\+\d[\d\s().-]{7,20}\d)/g,
    /(?:^|[^\d])([6-9]\d{4}[\s.-]?\d{5})(?!\d)/g,
    /(?:^|[^\d])(\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4})(?!\d)/g,
  ];

  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      const candidate = (match[1] ?? "").trim();
      const digits = candidate.replace(/\D/g, "").length;
      if (digits >= 10 && digits <= 15) return candidate;
    }
  }
  return null;
}

function findUrl(text: string, pattern: RegExp) {
  const match = pattern.exec(text);
  if (!match?.[0]) return null;
  return normalizeUrl(match[0]);
}

function findPortfolioUrl(text: string) {
  const excluded = /linkedin\.com|github\.com|facebook\.com|instagram\.com|twitter\.com|x\.com|youtube\.com|medium\.com|stackoverflow\.com|mailto:|tel:/i;
  for (const match of text.matchAll(/\b(?:https?:\/\/|www\.)[^\s<>"']+/gi)) {
    const candidate = match[0];
    if (!excluded.test(candidate) && /\.[a-z]{2,}/i.test(candidate)) return normalizeUrl(candidate);
  }
  return null;
}

const ROLE_NOUN =
  /\b(engineer|developer|architect|manager|analyst|scientist|designer|administrator|specialist|consultant|intern|researcher|tester|sre)\b/i;
const COMPANY_SUFFIX =
  /\b(inc|llc|ltd|pvt|private|limited|technologies|technology|solutions|systems|software|labs|group|corp|corporation|company|startup)\b/i;

function roleLine(lines: string[]) {
  return (
    lines.find(
      (line) =>
        line.length <= 100 &&
        ROLE_NOUN.test(line) &&
        !/https?:\/\/|www\.|@/.test(line) &&
        !/^\d/.test(line),
    ) ?? null
  );
}

function companyFromRoleLine(line: string | null) {
  if (!line) return null;
  const match = /\b(?:at|for|with|@)\s+([A-Z][\w.&'’\- ]{1,60})/.exec(line);
  if (match?.[1] && COMPANY_SUFFIX.test(match[1])) return singleLine(match[1], 80);
  return null;
}

const LOCATION_NAMES =
  /\b(bengaluru|bangalore|hyderabad|mumbai|delhi|noida|pune|chennai|kolkata|gurgaon|gurugram|remote|london|berlin|amsterdam|paris|toronto|vancouver|new york|san francisco|seattle|austin|boston|chicago|dubai|singapore|sydney|melbourne|nairobi|lagos|cape town|bangkok|jakarta)(?:\s*,\s*[a-z][a-z\s]{1,30})?/i;

function findLocation(lines: string[]) {
  for (const line of lines) {
    const match = LOCATION_NAMES.exec(line);
    if (match?.[0]) return singleLine(match[0], 80);
  }
  return null;
}

function findExperience(text: string) {
  const labelled = /(?:total\s+|professional\s+|relevant\s+)?experience\s*(?:[:–—-]\s*)?(\d{1,2}(?:\.\d+)?\s*\+?(?:\s*(?:to|-|–)\s*\d{1,2}(?:\.\d+)?)?\s*(?:years?|yrs?))/i.exec(
    text,
  );
  const withPhrase = /(\d{1,2}(?:\.\d+)?\s*\+?(?:\s*(?:to|-|–)\s*\d{1,2}(?:\.\d+)?)?\s*(?:years?|yrs?)\s*(?:of\s+)?(?:professional\s+|relevant\s+|total\s+)?experience)/i.exec(
    text,
  );
  const match = labelled?.[1] ?? withPhrase?.[1];
  if (!match) return null;
  return singleLine(match.replace(/\s+of\s+experience$/i, ""), 40);
}

/** Reads only what is explicitly present in the resume text. */
export function suggestProfileFromResume(text: string): ResumeProfileSuggestions {
  const cleaned = cleanWhitespace(text);
  if (!cleaned) {
    return {
      headline: null,
      currentDesignation: null,
      currentCompany: null,
      totalExperience: null,
      location: null,
      skills: [],
      linkedinUrl: null,
      githubUrl: null,
      portfolioUrl: null,
      email: null,
      phone: null,
    };
  }

  const lines = cleaned
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length >= 2 && line.length <= 240)
    .slice(0, 160);

  const role = roleLine(lines);
  const designationLabel = labelledValue(lines, /\b(?:current\s+)?(?:designation|job\s+title|title|role|position)\s*[:–—-]\s*(.+)$/i);
  const companyLabel = labelledValue(lines, /\b(?:current\s+)?(?:company|employer|organisation|organization)\s*[:–—-]\s*(.+)$/i);
  const designation = designationLabel ?? singleLine(role?.split(/\s+(?:at|for|with)\s+|\s*[|•]\s*/)[0] ?? null, 90);
  const currentCompany = companyLabel ?? companyFromRoleLine(role);

  const headlineLabel = labelledValue(lines, /\b(?:headline|professional\s+summary|profile)\s*[:–—-]\s*(.+)$/i);
  const headline = headlineLabel ?? singleLine(role, 110) ?? designation;

  return {
    headline,
    currentDesignation: designation,
    currentCompany,
    totalExperience: findExperience(cleaned),
    location:
      labelledValue(
        lines,
        /\b(?:location|based\s+in|city)\s*[:–—-]\s*(.+?)(?:\s*[.;|]\s*(?:skills?|technologies|tools|education|linkedin|github|portfolio|email|phone)\b|\s*$)/i,
      ) ?? findLocation(lines),
    skills: detectSkills(cleaned, 20),
    linkedinUrl: findUrl(cleaned, /\b(?:https?:\/\/)?(?:www\.)?linkedin\.com\/in\/[A-Za-z0-9._%-]+\/?/i),
    githubUrl: findUrl(cleaned, /\b(?:https?:\/\/)?(?:www\.)?github\.com\/[A-Za-z0-9._%-]+\/?/i),
    portfolioUrl: findPortfolioUrl(cleaned),
    email: findEmail(cleaned),
    phone: findPhone(cleaned),
  };
}
