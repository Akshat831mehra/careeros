import "server-only";
import { createTransport } from "nodemailer";
import { prisma } from "@/lib/prisma";

export type SendOutreachEmailInput = {
  to: string;
  subject: string;
  body: string;
  replyTo?: string | null;
};

export type SendOutreachEmailResult = {
  id: string;
  simulated?: boolean;
  error?: string;
};

type TemplateValues = {
  firstName?: string | null;
  company?: string | null;
  role?: string | null;
  yourName?: string | null;
};

const PLACEHOLDER_PATTERNS: Record<keyof TemplateValues, RegExp> = {
  firstName: /\{\{firstName\}\}/g,
  company: /\{\{company\}\}/g,
  role: /\{\{role\}\}/g,
  yourName: /\{\{yourName\}\}/g,
};

/** Replace supported template tokens with plain-text values. */
export function personalizeTemplate(body: string, values: TemplateValues) {
  let result = body;
  for (const [key, pattern] of Object.entries(PLACEHOLDER_PATTERNS) as [keyof TemplateValues, RegExp][]) {
    result = result.replace(pattern, values[key] ?? "");
  }
  return result;
}

function smtpConfig() {
  const host = process.env.SMTP_HOST;
  const port = process.env.SMTP_PORT;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  const from = process.env.SMTP_FROM;
  const missing = [
    !host && "SMTP_HOST",
    !port && "SMTP_PORT",
    !user && "SMTP_USER",
    !pass && "SMTP_PASS",
    !from && "SMTP_FROM",
  ].filter(Boolean) as string[];

  if (missing.length > 0 || !host || !port || !user || !pass || !from) {
    return { ready: false as const, missing };
  }

  const parsedPort = Number(port);
  return {
    ready: Number.isFinite(parsedPort) && parsedPort > 0 && parsedPort < 65536,
    host,
    port: parsedPort,
    user,
    pass,
    from,
    missing,
  } as const;
}

/**
 * Send a single outreach email. Missing SMTP configuration is treated as a
 * local outbox so the whole workflow stays usable in development.
 */
export async function sendOutreachEmail({
  to,
  subject,
  body,
  replyTo,
}: SendOutreachEmailInput): Promise<SendOutreachEmailResult> {
  const config = smtpConfig();

  if (!config.ready) {
    if (process.env.NODE_ENV !== "production") {
      const detail = config.missing.length ? ` (missing ${config.missing.join(", ")})` : " (invalid SMTP_PORT)";
      console.log(`[email] SMTP not configured${detail}; simulating send to ${to}`);
    }
    return {
      id: `local-outbox-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      simulated: true,
    };
  }

  try {
    const transport = createTransport({
      host: config.host,
      port: config.port,
      secure: config.port === 465,
      auth: { user: config.user, pass: config.pass },
    });

    const info = await transport.sendMail({
      from: config.from,
      to,
      subject,
      text: body,
      replyTo: replyTo ?? undefined,
    });

    transport.close();
    return { id: info.messageId };
  } catch (error) {
    if (process.env.NODE_ENV !== "production") {
      console.error("[email] SMTP send failed", error);
    }
    return { id: "", error: error instanceof Error ? error.message : "Could not send email" };
  }
}

const DEFAULT_TEMPLATES = [
  {
    name: "Cold outreach",
    category: "Outreach",
    subject: "Quick question about the {{role}} role at {{company}}",
    body: `Hi {{firstName}},

I came across the {{role}} opening at {{company}} and wanted to reach out directly. My background lines up well with what the team is building, and I'd love to learn more about the role.

Would you be open to a short chat this week?

Best,
{{yourName}}`,
  },
  {
    name: "Referral request",
    category: "Referral",
    subject: "Referral for the {{role}} role at {{company}}",
    body: `Hi {{firstName}},

I'm exploring the {{role}} opportunity at {{company}} and saw that you're part of the team. If the role is a fit, would you be comfortable referring me or pointing me toward the right person?

Happy to share my resume or answer any questions.

Thanks,
{{yourName}}`,
  },
  {
    name: "Follow-up",
    category: "Follow-up",
    subject: "Following up on the {{role}} role at {{company}}",
    body: `Hi {{firstName}},

I wanted to follow up on my note about the {{role}} role at {{company}}. I'm still very interested and would appreciate any update on next steps.

Thanks for your time,
{{yourName}}`,
  },
];

/** Seed a starter set of templates the first time a user visits templates. */
export async function ensureDefaultTemplates(userId: string) {
  const existing = await prisma.emailTemplate.findMany({
    where: { userId },
    orderBy: [{ isDefault: "desc" }, { name: "asc" }],
  });
  if (existing.length > 0) return existing;

  await prisma.emailTemplate.createMany({
    data: DEFAULT_TEMPLATES.map((template) => ({ ...template, userId, isDefault: true })),
  });

  return prisma.emailTemplate.findMany({
    where: { userId },
    orderBy: [{ isDefault: "desc" }, { name: "asc" }],
  });
}
