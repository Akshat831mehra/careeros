"use server";

import bcrypt from "bcryptjs";
import { redirect } from "next/navigation";
import { z } from "zod";
import { RATE_LIMIT_MESSAGE } from "@/lib/auth-messages";
import {
  normalizeAccountIdentifier,
  retryAfterSeconds,
  signupRules,
} from "@/lib/auth-rate-limit";
import { prisma } from "@/lib/prisma";
import { enforceRateLimit, getClientIdentity, type RateLimitDecision } from "@/lib/rate-limit";
import { hashSecurityValue, logSecurityEvent } from "@/lib/security-log";
import { createSession } from "@/lib/session";

export type SignupState = {
  status?: "idle" | "error" | "rate_limited";
  error?: string;
  retryAfter?: number;
  fields?: { name?: string; email?: string };
};

const signupSchema = z
  .object({
    name: z.string().trim().min(2, "Enter your name"),
    email: z.string().trim().toLowerCase().email("Enter a valid email address"),
    password: z.string().min(8, "Use at least 8 characters for your password"),
    confirmPassword: z.string().min(1, "Confirm your password"),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords don't match",
    path: ["confirmPassword"],
  });

const GENERIC_SIGNUP_ERROR = "Could not create your account. Check your details or sign in.";

function rateLimitedState(decision: RateLimitDecision, name: string, email: string): SignupState {
  const retryAfter = retryAfterSeconds(decision);
  return {
    status: "rate_limited",
    error: `${RATE_LIMIT_MESSAGE} Try again in ${retryAfter} seconds.`,
    retryAfter,
    fields: { name, email },
  };
}

export async function signupAction(_prevState: SignupState, formData: FormData): Promise<SignupState> {
  const raw = {
    name: formData.get("name"),
    email: formData.get("email"),
    password: formData.get("password"),
    confirmPassword: formData.get("confirmPassword"),
  };
  const parsed = signupSchema.safeParse(raw);

  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      status: "error",
      error: issue?.message ?? "Check your details and try again.",
      fields: {
        name: String(raw.name ?? ""),
        email: String(raw.email ?? ""),
      },
    };
  }

  const { name, password } = parsed.data;
  const email = normalizeAccountIdentifier(parsed.data.email);
  const identity = await getClientIdentity();
  const decision = await enforceRateLimit(signupRules(identity.ip, email), true);
  if (!decision.allowed) {
    logSecurityEvent("auth.signup.rate_limited", {
      scope: decision.scope,
      accountHash: hashSecurityValue(email),
      ipHash: hashSecurityValue(identity.ip),
      ipSource: identity.source,
      retryAfter: retryAfterSeconds(decision),
      outcome: "deny",
    });
    return rateLimitedState(decision, name, email);
  }

  const existing = await prisma.user.findUnique({
    where: { email },
    select: { id: true },
  });
  if (existing) {
    return { status: "error", error: GENERIC_SIGNUP_ERROR, fields: { name, email } };
  }

  const passwordHash = await bcrypt.hash(password, 12);

  try {
    const user = await prisma.user.create({
      data: {
        name,
        email,
        passwordHash,
        profile: { create: {} },
      },
      select: { id: true },
    });

    await createSession(user.id);
    logSecurityEvent("auth.signup.success", {
      scope: "signup",
      accountHash: hashSecurityValue(email),
      ipHash: hashSecurityValue(identity.ip),
      ipSource: identity.source,
      outcome: "allow",
    });
  } catch {
    return { status: "error", error: GENERIC_SIGNUP_ERROR, fields: { name, email } };
  }

  redirect("/");
}
