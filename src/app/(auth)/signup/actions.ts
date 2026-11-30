"use server";

import bcrypt from "bcryptjs";
import { redirect } from "next/navigation";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { RATE_LIMIT_MESSAGE } from "@/lib/auth-messages";
import { prisma } from "@/lib/prisma";
import {
  enforceRateLimit,
  getRequestIp,
  RATE_LIMIT_WINDOW_LONG,
  rateLimitKey,
} from "@/lib/rate-limit";
import { createSession } from "@/lib/session";

export type SignupState = {
  error?: string;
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
      error: issue?.message ?? "Check your details and try again.",
      fields: {
        name: String(raw.name ?? ""),
        email: String(raw.email ?? ""),
      },
    };
  }

  const { name, email, password } = parsed.data;
  const ip = await getRequestIp();
  const decision = await enforceRateLimit(
    [
      {
        key: rateLimitKey("signup-ip", ip),
        limit: 10,
        windowMs: RATE_LIMIT_WINDOW_LONG,
      },
      {
        key: rateLimitKey("signup-account", email),
        limit: 3,
        windowMs: RATE_LIMIT_WINDOW_LONG,
      },
    ],
    true,
  );
  if (!decision.allowed) {
    return { error: RATE_LIMIT_MESSAGE, fields: { name, email } };
  }

  const existing = await prisma.user.findUnique({
    where: { email },
    select: { id: true },
  });
  if (existing) {
    return { error: GENERIC_SIGNUP_ERROR, fields: { name, email } };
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
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return { error: GENERIC_SIGNUP_ERROR, fields: { name, email } };
    }
    return { error: GENERIC_SIGNUP_ERROR, fields: { name, email } };
  }

  redirect("/");
}
