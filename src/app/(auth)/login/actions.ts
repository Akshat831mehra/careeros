"use server";

import bcrypt from "bcryptjs";
import { redirect } from "next/navigation";
import { z } from "zod";
import { INVALID_CREDENTIALS_MESSAGE, RATE_LIMIT_MESSAGE } from "@/lib/auth-messages";
import { prisma } from "@/lib/prisma";
import {
  enforceRateLimit,
  getRequestIp,
  RATE_LIMIT_WINDOW_LONG,
  RATE_LIMIT_WINDOW_SHORT,
  rateLimitKey,
} from "@/lib/rate-limit";
import { createSession } from "@/lib/session";

export type LoginState = {
  error?: string;
  fields?: { email?: string };
};

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address"),
  password: z.string().min(1, "Enter your password"),
});

// A valid bcrypt hash used only to equalize work when an account does not exist.
const DUMMY_PASSWORD_HASH = "$2b$12$gr/eCbo3U.6//CC16ZMC1OIzpl9kX4BIPLrXjoP2hX1lM1CNRUmwO";

export async function loginAction(_prevState: LoginState, formData: FormData): Promise<LoginState> {
  const parsed = loginSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });

  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message ?? "Check your details and try again.",
      fields: { email: String(formData.get("email") ?? "") },
    };
  }

  const ip = await getRequestIp();
  const decision = await enforceRateLimit(
    [
      {
        key: rateLimitKey("login-ip", ip),
        limit: 20,
        windowMs: RATE_LIMIT_WINDOW_SHORT,
      },
      {
        key: rateLimitKey("login-account", parsed.data.email),
        limit: 10,
        windowMs: RATE_LIMIT_WINDOW_SHORT,
      },
    ],
    true,
  );
  if (!decision.allowed) {
    return { error: RATE_LIMIT_MESSAGE, fields: { email: parsed.data.email } };
  }

  const user = await prisma.user.findUnique({
    where: { email: parsed.data.email },
    select: { id: true, passwordHash: true },
  });

  const valid = await bcrypt.compare(parsed.data.password, user?.passwordHash ?? DUMMY_PASSWORD_HASH);
  if (!user || !valid) {
    return {
      error: INVALID_CREDENTIALS_MESSAGE,
      fields: { email: parsed.data.email },
    };
  }

  await createSession(user.id);
  redirect("/");
}

export async function demoLoginAction() {
  const enabled = process.env.ENABLE_DEMO_LOGIN === "true";
  const demoEmail = process.env.DEMO_EMAIL;
  if (!enabled || !demoEmail) {
    redirect("/login?error=demo-unavailable");
  }

  const ip = await getRequestIp();
  const decision = await enforceRateLimit(
    [
      {
        key: rateLimitKey("demo-login-ip", ip),
        limit: 10,
        windowMs: RATE_LIMIT_WINDOW_LONG,
      },
    ],
    true,
  );
  if (!decision.allowed) {
    redirect("/login?error=rate-limited");
  }

  const user = await prisma.user.findUnique({
    where: { email: demoEmail },
    select: { id: true },
  });

  if (!user) {
    redirect("/login?error=demo-unavailable");
  }

  await createSession(user.id);
  redirect("/");
}
