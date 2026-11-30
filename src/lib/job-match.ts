/**
 * Deterministic, local-only job matching. No network calls and no inference:
 * every claim in the result is backed by text from the profile or the posting.
 */

export type MatchProfile = {
  skills?: readonly string[] | null;
  preferredRoles?: readonly string[] | null;
  preferredLocations?: readonly string[] | null;
  headline?: string | null;
  currentDesignation?: string | null;
  totalExperience?: string | null;
  workMode?: string | null;
};

export type MatchJob = {
  title: string;
  companyName?: string | null;
  description?: string | null;
  location?: string | null;
  employmentType?: string | null;
};

export type JobMatchResult = {
  score: number;
  matchedSkills: string[];
  missingSkills: string[];
  reasons: string[];
};

type SkillEntry = { name: string; aliases: readonly string[] };

/** Curated vocabulary: we only report skills we can actually recognise in text. */
export const SKILL_VOCABULARY: readonly SkillEntry[] = [
  { name: "JavaScript", aliases: ["javascript", "js"] },
  { name: "TypeScript", aliases: ["typescript", "ts"] },
  { name: "React", aliases: ["react", "react.js", "reactjs"] },
  { name: "Next.js", aliases: ["next.js", "nextjs", "next js"] },
  { name: "Node.js", aliases: ["node.js", "nodejs", "node js"] },
  { name: "Python", aliases: ["python"] },
  { name: "Java", aliases: ["java"] },
  { name: "Go", aliases: ["golang"] },
  { name: "Rust", aliases: ["rust"] },
  { name: "C++", aliases: ["c++", "cpp"] },
  { name: "C#", aliases: ["c#", "csharp", "c sharp"] },
  { name: "PHP", aliases: ["php"] },
  { name: "Ruby", aliases: ["ruby"] },
  { name: "Swift", aliases: ["swift"] },
  { name: "Kotlin", aliases: ["kotlin"] },
  { name: "HTML", aliases: ["html"] },
  { name: "CSS", aliases: ["css"] },
  { name: "Tailwind CSS", aliases: ["tailwind", "tailwindcss"] },
  { name: "Angular", aliases: ["angular"] },
  { name: "Vue.js", aliases: ["vue.js", "vuejs", "vue"] },
  { name: "Express", aliases: ["express.js", "expressjs", "express"] },
  { name: "Django", aliases: ["django"] },
  { name: "Flask", aliases: ["flask"] },
  { name: "Spring Boot", aliases: ["spring boot", "springboot"] },
  { name: "PostgreSQL", aliases: ["postgresql", "postgres"] },
  { name: "MySQL", aliases: ["mysql"] },
  { name: "MongoDB", aliases: ["mongodb", "mongo"] },
  { name: "Redis", aliases: ["redis"] },
  { name: "Elasticsearch", aliases: ["elasticsearch", "elastic search"] },
  { name: "AWS", aliases: ["aws", "amazon web services"] },
  { name: "Azure", aliases: ["azure"] },
  { name: "GCP", aliases: ["gcp", "google cloud"] },
  { name: "Docker", aliases: ["docker"] },
  { name: "Kubernetes", aliases: ["kubernetes", "k8s"] },
  { name: "Terraform", aliases: ["terraform"] },
  { name: "Ansible", aliases: ["ansible"] },
  { name: "Jenkins", aliases: ["jenkins"] },
  { name: "GitHub Actions", aliases: ["github actions", "gh actions"] },
  { name: "CI/CD", aliases: ["ci/cd", "cicd"] },
  { name: "Git", aliases: ["git"] },
  { name: "GraphQL", aliases: ["graphql"] },
  { name: "REST APIs", aliases: ["rest api", "restful", "rest apis"] },
  { name: "SQL", aliases: ["sql"] },
  { name: "NoSQL", aliases: ["nosql"] },
  { name: "Kafka", aliases: ["kafka"] },
  { name: "RabbitMQ", aliases: ["rabbitmq", "rabbit mq"] },
  { name: "Linux", aliases: ["linux"] },
  { name: "Nginx", aliases: ["nginx"] },
  { name: "Prometheus", aliases: ["prometheus"] },
  { name: "Grafana", aliases: ["grafana"] },
  { name: "Figma", aliases: ["figma"] },
  { name: "Pandas", aliases: ["pandas"] },
  { name: "NumPy", aliases: ["numpy"] },
  { name: "TensorFlow", aliases: ["tensorflow"] },
  { name: "PyTorch", aliases: ["pytorch"] },
  { name: "Power BI", aliases: ["power bi", "powerbi"] },
  { name: "Tableau", aliases: ["tableau"] },
  { name: "Excel", aliases: ["excel"] },
  { name: "Selenium", aliases: ["selenium"] },
  { name: "Jest", aliases: ["jest"] },
  { name: "Playwright", aliases: ["playwright"] },
  { name: "SQLite", aliases: ["sqlite"] },
  { name: "Prisma", aliases: ["prisma"] },
];

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const SKILL_PATTERNS = SKILL_VOCABULARY.map((entry) => ({
  name: entry.name,
  patterns: entry.aliases.map((alias) => new RegExp(`(?<![a-z0-9])${escapeRegExp(alias)}(?![a-z0-9])`, "i")),
}));

/** Returns canonical skill names found in text, ordered by first appearance. */
export function detectSkills(text: string, limit = 20): string[] {
  const normalized = text.toLowerCase();
  const found: { name: string; index: number }[] = [];

  for (const entry of SKILL_PATTERNS) {
    let firstIndex = -1;
    for (const pattern of entry.patterns) {
      const match = pattern.exec(normalized);
      if (match && (firstIndex < 0 || match.index < firstIndex)) firstIndex = match.index;
    }
    if (firstIndex >= 0) found.push({ name: entry.name, index: firstIndex });
  }

  return found
    .sort((a, b) => a.index - b.index || a.name.localeCompare(b.name))
    .slice(0, Math.max(0, limit))
    .map((item) => item.name);
}

const ROLE_KEYWORDS = new Set([
  "engineer", "developer", "devops", "sre", "platform", "cloud", "software", "backend", "frontend",
  "fullstack", "data", "analyst", "scientist", "architect", "designer", "manager", "lead",
  "consultant", "specialist", "administrator", "support", "security", "network", "qa", "tester",
  "intern", "researcher", "product", "operations", "systems", "infrastructure", "database",
]);

const ROLE_STOPWORDS = new Set([
  "senior", "junior", "mid", "staff", "principal", "associate", "remote", "hybrid", "onsite",
  "hiring", "urgent", "job", "jobs", "position", "opening", "role", "and", "or", "with", "for",
  "the", "a", "an", "of", "to", "in", "at", "be", "as", "we", "our", "you", "your", "team",
]);

function roleTokens(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9+#./\-\s]/g, " ")
    .split(/[\s/\-]+/)
    .map((token) => token.replace(/^[.+#]+|[.+#]+$/g, ""))
    .filter((token) => token.length > 1 && !ROLE_STOPWORDS.has(token));
}

function normalizedSkills(values: readonly string[] | null | undefined) {
  const set = new Set<string>();
  for (const value of values ?? []) {
    const cleaned = value.trim().toLowerCase();
    if (cleaned) set.add(cleaned);
  }
  return set;
}

function profileHasSkill(profileSkills: Set<string>, jobSkill: string) {
  const entry = SKILL_VOCABULARY.find((item) => item.name === jobSkill);
  const candidates = entry ? [entry.name, ...entry.aliases] : [jobSkill];
  return candidates.some((candidate) => profileSkills.has(candidate.toLowerCase()));
}

function parseYears(value: string | null | undefined) {
  if (!value) return null;
  const match = /(?:^|\D)(\d{1,2})(?:\s*(?:to|-|–)\s*(\d{1,2}))?\s*\+?\s*(?:years|yrs|yr)/i.exec(value);
  if (!match) return null;
  const years = Number(match[1]);
  return Number.isFinite(years) && years <= 50 ? years : null;
}

function seniorityOf(value: string) {
  if (/\b(principal|staff|lead|senior|sr\.?)\b/i.test(value)) return "senior" as const;
  if (/\b(intern|fresher|graduate|entry[- ]?level|junior|jr\.?)\b/i.test(value)) return "junior" as const;
  if (/\b(manager|director|head of)\b/i.test(value)) return "manager" as const;
  return null;
}

/**
 * Scores a captured job against a candidate profile on four axes:
 * skills (50), title/role overlap (20), location/work mode (15), seniority (15).
 * Axes with no evidence in either text are excluded and the result is rescaled,
 * so missing data never adds points.
 */
export function scoreJobMatch(profile: MatchProfile, job: MatchJob): JobMatchResult {
  const jobTitle = job.title?.trim() ?? "";
  const jobText = [jobTitle, job.companyName, job.description, job.location, job.employmentType]
    .filter(Boolean)
    .join(" ");

  const jobSkills = detectSkills(jobText, 30);
  const profileSkills = normalizedSkills(profile.skills);
  const matchedSkills = jobSkills.filter((skill) => profileHasSkill(profileSkills, skill));
  const missingSkills = jobSkills.filter((skill) => !profileHasSkill(profileSkills, skill));

  const hasProfileData = Boolean(
    profileSkills.size ||
      profile.preferredRoles?.some((role) => role.trim()) ||
      profile.preferredLocations?.some((location) => location.trim()) ||
      profile.headline?.trim() ||
      profile.currentDesignation?.trim() ||
      profile.totalExperience?.trim() ||
      profile.workMode?.trim(),
  );

  if (!hasProfileData) {
    return {
      score: 0,
      matchedSkills: [],
      missingSkills,
      reasons: ["Add skills and preferences to your profile to see job matches."],
    };
  }

  const reasons: string[] = [];

  // Skills — the strongest signal, up to 50 points.
  let skillScore = 0;
  const skillWeight = jobSkills.length ? 50 : 0;
  if (!jobSkills.length) {
    reasons.push("No recognisable skill requirements in the posting.");
  } else {
    skillScore = Math.round((50 * matchedSkills.length) / jobSkills.length);
    if (matchedSkills.length) {
      reasons.push(`Matches ${matchedSkills.length} of ${jobSkills.length} listed skills (${matchedSkills.slice(0, 4).join(", ")}).`);
    } else {
      reasons.push(`None of the ${jobSkills.length} detected skills are in your profile yet.`);
    }
  }

  // Title / preferred-role overlap — up to 20 points.
  const profileRoleText = [profile.headline, profile.currentDesignation, ...(profile.preferredRoles ?? [])]
    .filter(Boolean)
    .join(" ");
  const profileRoleTokens = new Set(roleTokens(profileRoleText).filter((token) => ROLE_KEYWORDS.has(token)));
  const jobRoleTokens = Array.from(new Set(roleTokens(jobTitle).filter((token) => ROLE_KEYWORDS.has(token))));
  const matchedRoles = jobRoleTokens.filter((token) => profileRoleTokens.has(token));
  const exactRole = Boolean(
    profileRoleText &&
      (profileRoleText.toLowerCase().includes(jobTitle.toLowerCase()) ||
        jobTitle.toLowerCase().includes(profileRoleText.toLowerCase())),
  );

  let titleScore = 0;
  const titleWeight = jobRoleTokens.length ? 20 : 0;
  if (!jobRoleTokens.length) {
    reasons.push("No role keywords detected in the job title.");
  } else {
    const ratio = exactRole ? 1 : matchedRoles.length / jobRoleTokens.length;
    titleScore = Math.round(20 * ratio);
    if (ratio >= 0.6) reasons.push("Job title closely matches your target roles.");
    else if (matchedRoles.length) reasons.push(`Title shares keywords: ${matchedRoles.slice(0, 3).join(", ")}.`);
    else reasons.push("Job title does not overlap with your target roles.");
  }

  // Location / work mode — up to 15 points.
  const jobLocation = (job.location ?? "").trim().toLowerCase();
  const preferredLocations = (profile.preferredLocations ?? [])
    .map((location) => location.trim().toLowerCase())
    .filter(Boolean);
  const remoteRole = /\bremote\b/.test(jobLocation) || /\bremote\b/.test(jobText);
  const preferredRemote = preferredLocations.some((location) => location.includes("remote"));

  let locationScore = 0;
  let locationWeight = 0;
  if (!jobLocation && !remoteRole) {
    reasons.push("No location stated in the posting.");
  } else if (!preferredLocations.length && !profile.workMode) {
    reasons.push("Add preferred locations to score location fit.");
  } else {
    locationWeight = 15;
    if (
      (remoteRole && (preferredRemote || profile.workMode?.toUpperCase() === "REMOTE")) ||
      preferredLocations.some((location) => jobLocation.includes(location) || location.includes(jobLocation))
    ) {
      locationScore = 15;
      reasons.push(remoteRole ? "Remote role matches your preferences." : "Location matches your preferences.");
    } else {
      reasons.push(`Location${job.location ? ` (${job.location})` : ""} is outside your preferences.`);
    }
  }

  // Seniority / experience — up to 15 points.
  const experienceMatch = /\b(\d{1,2})(?:\s*(?:to|-|–)\s*(\d{1,2}))?\s*\+?\s*(?:years|yrs|yr)\b/i.exec(jobText);
  const jobMinYears = experienceMatch ? Number(experienceMatch[1]) : null;
  const profileYears = parseYears(profile.totalExperience);
  const jobSeniority = seniorityOf(jobTitle);
  const profileSeniority = seniorityOf(profileRoleText);

  let experienceScore = 0;
  let experienceWeight = 0;
  if (jobMinYears != null && profileYears != null) {
    experienceWeight = 15;
    if (profileYears >= jobMinYears) {
      experienceScore = 15;
      reasons.push(`Your ${profileYears} years meet the ${jobMinYears}+ year requirement.`);
    } else {
      experienceScore = Math.max(0, 15 - (jobMinYears - profileYears) * 5);
      reasons.push(`Posting asks for ${jobMinYears}+ years; your profile lists ${profileYears}.`);
    }
  } else if (jobMinYears != null) {
    experienceWeight = 15;
    reasons.push(`Posting asks for ${jobMinYears}+ years; add your experience to gauge fit.`);
  } else if (jobSeniority && profileSeniority) {
    experienceWeight = 15;
    experienceScore = jobSeniority === profileSeniority ? 12 : 5;
    reasons.push(
      jobSeniority === profileSeniority
        ? `Seniority (${jobSeniority}) aligns with your profile.`
        : `Posting reads ${jobSeniority}; your profile reads ${profileSeniority}.`,
    );
  } else {
    reasons.push("No clear experience requirement in the posting.");
  }

  if (jobSeniority && profileSeniority && jobSeniority !== profileSeniority && experienceScore > 8) {
    experienceScore = 8;
  }

  const possible = skillWeight + titleWeight + locationWeight + experienceWeight;
  const earned = skillScore + titleScore + locationScore + experienceScore;
  const score = possible > 0 ? Math.max(0, Math.min(100, Math.round((earned / possible) * 100))) : 0;
  return { score, matchedSkills, missingSkills, reasons };
}
